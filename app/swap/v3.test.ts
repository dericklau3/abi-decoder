import { test, expect } from "bun:test";
import { solidityPacked } from "ethers";
import { address } from "./v2";
import { v3ABI, v3Networks, v3Request } from "./v3";

const native = { symbol: "ETH", address: "", decimals: 18 };
const a = { ...native, address: "0x" + "11".repeat(20) };
const b = { ...native, address: "0x" + "22".repeat(20) };
const wrapped = "0x" + "33".repeat(20);
const router = "0x" + "44".repeat(20),
  receiver = "0x" + "55".repeat(20);
function decode(data: string) {
  const [deadline, calls] = v3ABI.decodeFunctionData(
    "multicall(uint256,bytes[])",
    data,
  );
  expect(deadline).toBe(123n);
  return Array.from(calls as string[], (data) =>
    v3ABI.parseTransaction({ data })!,
  );
}
test("预设地址可用且与合约交互使用相同的 SwapRouter02 签名", () => {
  for (const entry of Object.values(v3Networks)) {
    expect(address(entry!.router)).toBe(entry!.router);
    expect(address(entry!.quoter)).toBe(entry!.quoter);
  }
  expect(v3ABI.getFunction("exactInputSingle")!.selector).toBe("0x04e45aaf");
});
test("原生币买入带 value 和退款，截止时间在 multicall 外层", () => {
  const req = v3Request(
    router,
    native,
    b,
    100n,
    [wrapped, b.address],
    [500],
    90n,
    receiver,
    123,
  );
  const [swap, refund] = decode(req.data);
  expect(req.value).toBe(100n);
  expect(swap.args[0].toArray()).toEqual([
    wrapped,
    b.address,
    500n,
    receiver,
    100n,
    90n,
    0n,
  ]);
  expect(refund.name).toBe("refundETH");
});
test("卖出时先将包装币发给 Router，再解包到收款地址", () => {
  const req = v3Request(
    router,
    a,
    native,
    100n,
    [a.address, wrapped],
    [3000],
    90n,
    receiver,
    123,
  );
  const [swap, unwrap] = decode(req.data);
  expect(req.value).toBe(0n);
  expect(swap.args[0].recipient).toBe(router);
  expect(unwrap.signature).toBe("unwrapWETH9(uint256,address)");
  expect(unwrap.args.toArray()).toEqual([90n, receiver]);
});
test("多跳独立编码费率并保留最低到账量", () => {
  const path = [a.address, wrapped, b.address];
  const req = v3Request(
    router,
    a,
    b,
    100n,
    path,
    [100, 10000],
    90n,
    receiver,
    123,
  );
  const calls = decode(req.data);
  expect(calls).toHaveLength(1);
  expect(calls[0].name).toBe("exactInput");
  expect(calls[0].args[0].toArray()).toEqual([
    solidityPacked(
      ["address", "uint24", "address", "uint24", "address"],
      [a.address, 100, wrapped, 10000, b.address],
    ),
    receiver,
    100n,
    90n,
  ]);
  expect(() =>
    v3Request(router, a, b, 100n, path, [500], 90n, receiver, 123),
  ).toThrow();
  expect(() =>
    v3Request(router, a, b, 100n, path, [500, 500], 0n, receiver, 123),
  ).toThrow();
});
