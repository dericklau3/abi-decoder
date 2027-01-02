import { expect, test } from "bun:test";
import { confirmTransaction, type SubmittedTx } from "./transaction-confirmation";

const ok = { hash: "original", status: 1, blockNumber: 23 };
const failed = { ...ok, status: 0 };
function check(wait: SubmittedTx["wait"]) {
  return confirmTransaction({ hash: ok.hash, wait }, "兑换", "兑换成功");
}
function rejection(error: unknown) {
  return check(() => Promise.reject(error));
}

test("one confirmation and status 1 are required for success", async () => {
  const result = await check(async (confirmations, timeout) => {
    expect(confirmations).toBe(1);
    expect(timeout).toBe(120000);
    return ok;
  });
  expect(result.kind).toBe("success");
  expect(result.message).toContain("#23");
  expect((await check(async () => failed)).kind).toBe("failed");
  expect((await rejection({ code: "CALL_EXCEPTION", receipt: failed })).kind).toBe("failed");
});

test("timeout, missing status and provider errors preserve the hash without claiming failure", async () => {
  for (const result of [
    await check(async () => null),
    await check(async () => ({ ...ok, status: null })),
    await rejection({ code: "TIMEOUT" }),
    await rejection(new Error("network")),
  ]) {
    expect(result.kind).toBe("unknown");
    expect(result.hash).toBe(ok.hash);
  }
});

test("repricing follows the mined transaction; cancellation and replacement never confirm the original", async () => {
  const replacement = {
    code: "TRANSACTION_REPLACED", reason: "repriced", cancelled: false,
    receipt: { ...ok, hash: "new" },
  };
  const result = await rejection(replacement);
  expect(result.hash).toBe("new");
  expect(result.kind).toBe("success");
  expect((await rejection({ ...replacement, receipt: failed })).kind).toBe("failed");
  for (const reason of ["cancelled", "replaced"]) {
    const other = await rejection({ ...replacement, reason, cancelled: true });
    expect(other.kind).toBe("replaced");
    expect(other.hash).toBe(ok.hash);
  }
});
