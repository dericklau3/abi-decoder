import { describe, expect, test } from "bun:test";
import { buildReplacement, bumpFee, parsePool, submitReplacement, directWalletRpc, compareBroadcast, type FeeInput } from "./mempool-utils";
import type { RawRpc } from "./encoder-transaction-utils";
const account = "0x0000000000000000000000000000000000000001";
const to = "0x0000000000000000000000000000000000000002";
const hash = "0x" + "ab".repeat(32);
const raw = { hash, from: account, to, nonce: "0x78", gas: "0x7530", gasPrice: "0xb2d05e00", value: "0x1", input: "0x12345678", type: "0x0", blockNumber: null, blockHash: null };
const original = parsePool({ pending: { "120": raw }, queued: {} }, account)[0];
const fee: FeeInput = { mode: "legacy", gasPrice: "3.6", maxFee: "", priorityFee: "" };
const input = { account, chainId: 97, nonce: 120n, gas: "21000", fee, action: "cancel" as const };

describe("mempool", () => {
  test("only parses the current wallet's unconfirmed pending/queued transactions", () => {
    expect(parsePool({ pending: { "120": raw, "121": { ...raw, from: to }, "122": { ...raw, blockNumber: "0x1" } }, queued: {} }, account)).toHaveLength(1);
    expect(parsePool({ pending: {}, queued: { "120": raw } }, account)[0].queued).toBe(true);
  });
  test("manual cancellation preserves selected nonce and sends zero to self", () => {
    expect(buildReplacement(input)).toEqual({ from: account, to: account, nonce: "0x78", chainId: "0x61", gas: "0x5208", value: "0x0", data: "0x", gasPrice: "0xd693a400" });
  });
  test("speedup preserves original calldata, value, gas and target", () => {
    const request = buildReplacement({ ...input, gas: original.gas.toString(), action: "speed", original });
    expect(request.to).toBe(to); expect(request.data).toBe(raw.input); expect(request.value).toBe(raw.value); expect(request.gas).toBe(raw.gas);
    expect(() => buildReplacement({ ...input, original, fee: { ...fee, gasPrice: "3" } })).toThrow();
    expect(bumpFee(1n,10)).toBe(2n);
  });
  test("dynamic replacement requires both fee caps to rise", () => {
    const dynamic = { ...original, type: 2n, maxFeePerGas: 3000000000n, maxPriorityFeePerGas: 1000000000n };
    expect(() => buildReplacement({ ...input, original: dynamic })).toThrow();
    expect(() => buildReplacement({ ...input, original: dynamic, fee: { mode: "dynamic", gasPrice: "", maxFee: "3.6", priorityFee: "1" } })).toThrow();
    expect(buildReplacement({ ...input, original: dynamic, fee: { mode: "dynamic", gasPrice: "", maxFee: "3.6", priorityFee: "1.2" } }).maxPriorityFeePerGas).toBe("0x47868c00");
  });
  test("rejects consumed nonce, account change, confirmed original or delegated account before send", async () => {
    for (const override of [{ eth_getTransactionCount: "0x79" }, { eth_accounts: [to] }, { eth_getTransactionReceipt: {} }, { eth_getCode: "0xef0100" }]) {
      const calls: string[] = [];
      const responses: Record<string, unknown> = { eth_chainId: "0x61", eth_getTransactionCount: "0x78", eth_getTransactionReceipt: null, eth_getCode: "0x", eth_accounts: [account], eth_sendTransaction: hash, ...override };
      const rpc: RawRpc = { async send(method) { calls.push(method); return responses[method]; } };
      await expect(submitReplacement(rpc, { ...input, original }, () => true)).rejects.toThrow();
      expect(calls).not.toContain("eth_sendTransaction");
    }
  });
});

describe("wallet diagnostics", () => {
  test("raw provider receives the exact request without wrapper changes", async () => {
    const requests: { method: string; params: unknown[] }[] = [];
    const responses: Record<string, unknown> = { eth_chainId: "0x61", eth_getTransactionCount: "0x68a", eth_getCode: "0x", eth_accounts: [account], eth_sendTransaction: hash };
    const rpc = directWalletRpc({ async request(payload: { method: string; params: unknown[] }) { requests.push(payload); return responses[payload.method]; } });
    const snapshots: Record<string, unknown>[] = [];
    const next = { ...input, nonce: 1674n, fee: { ...fee, gasPrice: "1" } };
    expect(await submitReplacement(rpc, next, () => true, (fields) => snapshots.push(fields))).toBe(hash);
    expect(requests.at(-1)).toEqual({ method: "eth_sendTransaction", params: [snapshots[0]] });
    expect(snapshots[0].nonce).toBe("0x68a");
    expect(snapshots[0].gasPrice).toBe("0x3b9aca00");
    expect(snapshots[0]).not.toHaveProperty("type");
  });
  test("detects changed nonce and gas price after broadcast", () => {
    const request = buildReplacement({ ...input, nonce: 1674n, fee: { ...fee, gasPrice: "1" } });
    const actual = { ...request, hash, nonce: "0x68c", gasPrice: "0x7270e00" };
    const comparison = compareBroadcast(request, actual, hash)!;
    expect(comparison.status).toBe("mismatch");
    expect(comparison.fields.find((f) => f.name === "nonce")?.actual).toBe("1676");
    expect(comparison.fields.find((f) => f.name === "gasPrice")?.state).toBe("mismatch");
    expect(compareBroadcast(request, { ...request, hash }, hash)?.status).toBe("match");
    expect(compareBroadcast(request, null, hash)).toBeNull();
    expect(compareBroadcast(request, { ...request, hash, nonce: undefined }, hash)?.status).toBe("incomplete");
  });
});
