import { describe, expect, test } from "bun:test";
import { buildRawTransaction, simulateRawTransaction, sendRawTransaction, readRawReceipt, type RawRpc } from "./encoder-transaction-utils";

const input = { chainId: 56, account: "0x0000000000000000000000000000000000000001", to: "0x0000000000000000000000000000000000000002", data: "0x12345678", value: "0.5", decimals: 18, gas: "" };
const tx = buildRawTransaction(input);
const hash = "0x" + "ab".repeat(32);

function mock(overrides: Record<string, unknown> = {}) {
  const calls: { method: string; params: unknown[] }[] = [];
  const responses: Record<string, unknown> = {
    eth_chainId: "0x38", eth_accounts: [tx.from], eth_getCode: "0x6000",
    eth_estimateGas: "0x5208", eth_call: "0x", eth_sendTransaction: hash,
    ...overrides,
  };
  const rpc: RawRpc = { async send(method, params) {
    calls.push({ method, params });
    const result = responses[method];
    if (result instanceof Error) throw result;
    return result;
  } };
  return { rpc, calls };
}

describe("encoder raw transaction", () => {
  test("builds exact value and calldata without ABI", () => {
    expect(BigInt(tx.value)).toBe(500000000000000000n);
    expect(tx.data).toBe(input.data);
    expect(() => buildRawTransaction({ ...input, data: "0x" })).toThrow();
    expect(() => buildRawTransaction({ ...input, value: "-1" })).toThrow();
    expect(() => buildRawTransaction({ ...input, gas: "0" })).toThrow();
    expect(() => buildRawTransaction({ ...input, to: "0x" + "00".repeat(20) })).toThrow();
  });
  test("simulation uses sender, value, data and buffered gas, without sending", async () => {
    const { rpc, calls } = mock();
    const result = await simulateRawTransaction(rpc, tx);
    expect(BigInt(result.gas)).toBe(25200n);
    expect(calls.find((call) => call.method === "eth_call")?.params[0]).toEqual({ from: tx.from, to: tx.to, value: tx.value, data: tx.data, gas: result.gas });
    expect(calls.some((call) => call.method === "eth_sendTransaction")).toBe(false);
  });
  test("optional simulation rejects a revert without sending", async () => {
    const { rpc, calls } = mock({ eth_call: new Error("revert") });
    await expect(simulateRawTransaction(rpc, tx)).rejects.toThrow();
    expect(calls.some((call) => call.method === "eth_sendTransaction")).toBe(false);
  });
  test("direct send skips simulation and wallet estimates automatic gas", async () => {
    const { rpc, calls } = mock({ eth_call: new Error("revert"), eth_estimateGas: new Error("unavailable") });
    expect(await sendRawTransaction(rpc, tx, () => true)).toBe(hash);
    expect(calls.map((call) => call.method)).toEqual(["eth_chainId", "eth_accounts", "eth_sendTransaction"]);
    expect(calls.at(-1)?.params).toEqual([{ from: tx.from, to: tx.to, data: tx.data, value: tx.value, chainId: "0x38" }]);
  });
  test("direct send preserves custom gas", async () => {
    const { rpc, calls } = mock();
    await sendRawTransaction(rpc, { ...tx, gas: "0x6270" }, () => true);
    expect(calls.at(-1)?.params).toEqual([{ from: tx.from, to: tx.to, data: tx.data, value: tx.value, gas: "0x6270", chainId: "0x38" }]);
  });
  test("mismatched chain or account never sends", async () => {
    for (const overrides of [{ eth_chainId: "0x1" }, { eth_accounts: [] }]) {
      const { rpc, calls } = mock(overrides);
      await expect(sendRawTransaction(rpc, tx, () => true)).rejects.toThrow();
      expect(calls.some((call) => call.method === "eth_sendTransaction")).toBe(false);
    }
  });
  test("invalidates changed inputs before wallet request", async () => {
    const { rpc, calls } = mock();
    let checks = 0;
    await expect(sendRawTransaction(rpc, tx, () => ++checks === 1)).rejects.toThrow();
    expect(calls.some((call) => call.method === "eth_sendTransaction")).toBe(false);
  });
  test("receipt statuses distinguish pending, success and failure", async () => {
    for (const [receipt, expected] of [[null, "pending"], [{ transactionHash: hash, status: "0x1" }, "success"], [{ transactionHash: hash, status: "0x0" }, "failed"]] as const) {
      const { rpc } = mock({ eth_getTransactionReceipt: receipt });
      expect(await readRawReceipt(rpc, tx.chainId, hash)).toBe(expected);
    }
  });
  test("network changes and RPC errors are not failed receipts", async () => {
    await expect(readRawReceipt(mock({ eth_chainId: "0x1" }).rpc, tx.chainId, hash)).rejects.toThrow();
    await expect(readRawReceipt(mock({ eth_getTransactionReceipt: new Error("RPC unavailable") }).rpc, tx.chainId, hash)).rejects.toThrow();
    await expect(readRawReceipt(mock({ eth_getTransactionReceipt: { transactionHash: "0xwrong", status: "0x0" } }).rpc, tx.chainId, hash)).rejects.toThrow();
  });
});
