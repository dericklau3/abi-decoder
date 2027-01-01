import { expect, test } from "bun:test";
import { ZeroAddress } from "ethers";
import { bps, deduct, swapRequest, routerABI, address } from "./v2";

const native = { address: "", symbol: "ETH", decimals: 18 };
const a = { address: "0x" + "11".repeat(20), symbol: "A", decimals: 18 };
const b = { ...a, address: "0x" + "22".repeat(20) };
const router = "0x" + "33".repeat(20);
const recipient = "0x" + "44".repeat(20);

test("税率和滑点分步向下取整，禁止零保护", () => {
  expect(deduct(deduct(10000n, bps("3.25")), bps("0.5"))).toBe(9626n);
  expect(() => deduct(1n, 1n)).toThrow();
  for (const s of ["-1", "100", "0.001", ""]) expect(() => bps(s)).toThrow();
  expect(() => address(ZeroAddress)).toThrow();
  expect(() =>
    swapRequest(router, a, b, 99n, [a.address, b.address], 0n, recipient, 123),
  ).toThrow();
});
for (const [from, to, method] of [
  [native, b, "ETHForTokens"],
  [a, native, "TokensForETH"],
  [a, b, "TokensForTokens"],
] as const) {
  test(method + " 使用扣税兼容方法并保留原始支付数量和税后下限", () => {
    const path = [a.address, b.address];
    const request = swapRequest(
      router,
      from,
      to,
      100n,
      path,
      90n,
      recipient,
      123,
    );
    const call = routerABI.parseTransaction(request)!;
    expect(call.name).toBe(
      "swapExact" + method + "SupportingFeeOnTransferTokens",
    );
    expect(request.value).toBe(from.address ? 0n : 100n);
    expect(call.args.toArray(true)).toEqual([
      ...(from.address ? [100n] : []),
      90n,
      path,
      recipient,
      123n,
    ]);
  });
}
