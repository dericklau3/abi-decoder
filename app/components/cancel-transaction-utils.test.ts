import { describe, expect, test } from "bun:test";
import { buildCancellation, bumpFee, loadCancellationContext, submitCancellation, directWalletRpc, type FeeInput } from "./cancel-transaction-utils";
import type { RawRpc } from "./encoder-transaction-utils";
const account = "0x0000000000000000000000000000000000000001";
const to = "0x0000000000000000000000000000000000000002";
const hash = "0x" + "ab".repeat(32);
const fee: FeeInput = { mode: "legacy", gasPrice: "3.6", maxFee: "", priorityFee: "" };
const input = { account, chainId: 97, nonce: 120n, gas: "21000", fee };

describe("manual cancellation", () => {
  test("only queries chain, confirmed nonce and gas price, never the pending pool", async () => {
    const calls: { method: string; params: unknown[] }[] = [];
    const responses: Record<string, unknown> = { eth_chainId: "0x61", eth_getTransactionCount: "0x78", eth_gasPrice: "0xb2d05e00" };
    const rpc: RawRpc = { async send(method, params) { calls.push({ method, params }); return responses[method]; } };
    expect(await loadCancellationContext(rpc, 97, account)).toEqual({ latest: 120n, gasPrice: 3000000000n });
    expect(calls).toEqual([
      { method: "eth_chainId", params: [] },
      { method: "eth_getTransactionCount", params: [account, "latest"] },
      { method: "eth_gasPrice", params: [] },
      { method: "eth_chainId", params: [] },
    ]);
  });
  test("manual cancellation preserves selected nonce and sends zero to self", () => {
    expect(buildCancellation(input)).toEqual({ from: account, to: account, nonce: "0x78", chainId: "0x61", gas: "0x5208", value: "0x0", data: "0x", gasPrice: "0xd693a400" });
  });
  test("validates nonce, gas and dynamic fees", () => {
    expect(bumpFee(1n, 10)).toBe(2n);
    expect(() => buildCancellation({ ...input, nonce: -1n })).toThrow();
    expect(() => buildCancellation({ ...input, gas: "20999" })).toThrow();
    expect(() => buildCancellation({ ...input, fee: { mode: "dynamic", gasPrice: "", maxFee: "1", priorityFee: "2" } })).toThrow();
    expect(buildCancellation({ ...input, fee: { mode: "dynamic", gasPrice: "", maxFee: "3.6", priorityFee: "1.2" } }).maxPriorityFeePerGas).toBe("0x47868c00");
  });
  test("rejects consumed nonce, account change, wrong chain or delegated account before send", async () => {
    for (const override of [{ eth_getTransactionCount: "0x79" }, { eth_accounts: [to] }, { eth_chainId: "0x1" }, { eth_getCode: "0xef0100" }]) {
      const calls: string[] = [];
      const responses: Record<string, unknown> = { eth_chainId: "0x61", eth_getTransactionCount: "0x78", eth_getCode: "0x", eth_accounts: [account], eth_sendTransaction: hash, ...override };
      const rpc: RawRpc = { async send(method) { calls.push(method); return responses[method]; } };
      await expect(submitCancellation(rpc, input, () => true)).rejects.toThrow();
      expect(calls).not.toContain("eth_sendTransaction");
    }
  });
});

describe("direct wallet provider", () => {
  test("raw provider receives the exact request without wrapper changes", async () => {
    const requests: { method: string; params: unknown[] }[] = [];
    const responses: Record<string, unknown> = { eth_chainId: "0x61", eth_getTransactionCount: "0x68a", eth_getCode: "0x", eth_accounts: [account], eth_sendTransaction: hash };
    const rpc = directWalletRpc({ async request(payload: { method: string; params: unknown[] }) { requests.push(payload); return responses[payload.method]; } });
    const next = { ...input, nonce: 1674n, fee: { ...fee, gasPrice: "1" } };
    expect(await submitCancellation(rpc, next, () => true)).toBe(hash);
    expect(requests.at(-1)).toEqual({ method: "eth_sendTransaction", params: [buildCancellation(next)] });
    const fields = requests.at(-1)?.params[0] as Record<string, unknown>;
    expect(fields.nonce).toBe("0x68a");
    expect(fields.gasPrice).toBe("0x3b9aca00");
    expect(fields).not.toHaveProperty("type");
  });
});
