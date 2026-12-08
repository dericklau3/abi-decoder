import { describe, expect, test } from "bun:test";
import { Interface } from "ethers";
import { decodeReceiptLogs, fetchEventReceipt, type ReceiptLog } from "./receipt-event-utils";

const erc20 = new Interface(["event Transfer(address indexed from,address indexed to,uint256 value)"]);
const erc721 = new Interface(["event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)"]);
const vault = new Interface(["event Deposit(address indexed owner,uint256 amount)"]);
const from = "0x0000000000000000000000000000000000000001";
const to = "0x0000000000000000000000000000000000000002";
const hash = "0x" + "12".repeat(32);
const abi = (name: string, iface: Interface) => ({ name, abi: iface.formatJson() });
const log = (index: number, iface: Interface, name: string, values: unknown[]): ReceiptLog => ({
  index, address: to, ...iface.encodeEventLog(iface.getEvent(name)!, values),
});
const saved = [abi("ERC20", erc20), abi("ERC721", erc721), abi("Vault", vault)];

describe("receipt event decoding", () => {
  test("matches every log using all ABIs, distinguishing ERC20 and ERC721 Transfer", () => {
    const logs = [log(3, erc20, "Transfer", [from, to, 10n]), log(4, erc721, "Transfer", [from, to, 99n]), log(5, vault, "Deposit", [from, 7n])];
    const result = decodeReceiptLogs(logs, saved).logs;
    expect(result.map((item) => item.index)).toEqual([3, 4, 5]);
    expect(result.map((item) => item.status)).toEqual(["decoded", "decoded", "decoded"]);
    expect(result.map((item) => item.matches[0].abiNames)).toEqual([["ERC20"], ["ERC721"], ["Vault"]]);
    expect(result[0].matches[0].args[2].value).toBe("10");
    expect(result[1].matches[0].args[2].value).toBe("99");
  });
  test("retains unknown and invalid logs without interrupting valid logs", () => {
    const unknown = { index: 1, address: to, topics: [], data: "0x" };
    const valid = log(2, erc20, "Transfer", [from, to, 1n]);
    const invalid = { ...valid, index: 3, data: "0x" };
    const result = decodeReceiptLogs([unknown, invalid, valid], [...saved, { name: "Broken", abi: "!" }]);
    expect(result.logs.map((item) => item.status)).toEqual(["unmatched", "invalid", "decoded"]);
    expect(result.logs[0].data).toBe("0x");
    expect(result.invalidAbiNames).toEqual(["Broken"]);
  });
  test("groups duplicate definitions and exposes ambiguous indexed layouts", () => {
    const a = new Interface(["event Example(uint256 indexed a,uint256 b)"]);
    const b = new Interface(["event Example(uint256 a,uint256 indexed b)"]);
    const item = log(1, a, "Example", [1n, 2n]);
    const result = decodeReceiptLogs([item], [abi("A", a), abi("Duplicate", a), abi("B", b)]).logs[0];
    expect(result.status).toBe("ambiguous");
    expect(result.matches.map((m) => m.abiNames)).toEqual([["A", "Duplicate"], ["B"]]);
  });
  test("returns the hash for indexed dynamic values and serializes large integers", () => {
    const iface = new Interface(["event Message(string indexed text,uint256 amount)"]);
    const item = log(1, iface, "Message", ["hello", 2n ** 200n]);
    const result = decodeReceiptLogs([item], [abi("Message", iface)]).logs[0];
    expect(result.status).toBe("decoded");
    expect(result.matches[0].args[0].value).toEqual({ hash: item.topics[1], note: "indexed 动态值仅保留哈希" });
    expect(result.matches[0].args[1].value).toBe((2n ** 200n).toString());
  });
  test("rejects excess event data", () => {
    const item = log(1, erc20, "Transfer", [from, to, 1n]);
    expect(decodeReceiptLogs([{ ...item, data: item.data + "00".repeat(32) }], saved).logs[0].status).toBe("invalid");
  });
});

describe("fetchEventReceipt", () => {
  const receipt = { hash, blockNumber: 1, status: 1, logs: [] };
  test("reads the receipt using the connected network and validates the hash", async () => {
    const calls: string[] = [];
    const provider = {
      send: async (method: string) => { calls.push(method); return "0x38"; },
      getTransactionReceipt: async (value: string) => { calls.push(value); return receipt; },
    };
    expect(await fetchEventReceipt(provider, 56, hash)).toEqual(receipt);
    expect(calls).toEqual(["eth_chainId", hash, "eth_chainId"]);
    await expect(fetchEventReceipt(provider, 56, "0x12")).rejects.toThrow("交易哈希");
  });
  test("rejects a switched network or absent receipt", async () => {
    let count = 0;
    const switched = { send: async () => ++count === 1 ? "0x38" : "0x1", getTransactionReceipt: async () => receipt };
    await expect(fetchEventReceipt(switched, 56, hash)).rejects.toThrow("网络已切换");
    const absent = { send: async () => "0x38", getTransactionReceipt: async () => null };
    await expect(fetchEventReceipt(absent, 56, hash)).rejects.toThrow("未找到交易回执");
  });
});
