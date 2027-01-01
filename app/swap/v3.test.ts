import { test, expect } from "bun:test";
import { solidityPacked, type Provider, type TransactionRequest } from "ethers";
import { address } from "./v2";
import {
  getV3Quote,
  parseFeePercent,
  feeLabel,
  tiers,
  v3ABI,
  v3Networks,
  v3Request,
} from "./v3";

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

test("V3 自动报价包含 0.25%，自定义百分比精确转换到百万分位", () => {
  expect(tiers).toContain(2500);
  for (const fee of [...tiers, 1, 1234, 999999])
    expect(parseFeePercent(feeLabel(fee).slice(0, -1))).toBe(fee);
  expect(parseFeePercent(".25")).toBe(2500);
  for (const bad of ["", "0", "0.0000", "-1", "100", "0.00001", "1e-1", "2500"])
    expect(() => parseFeePercent(bad)).toThrow();
});

test("V3 通过钱包直接模拟 Router，多跳使用完整支付路径", async () => {
  const method = "multicall(uint256,bytes[])";
  const paths: string[] = [];
  const provider = {
    async call(req: TransactionRequest) {
      if (req.from !== receiver || req.to !== router || req.value !== 0n)
        throw Error("模拟参数有误");
      const [, calls] = v3ABI.decodeFunctionData(method, req.data!);
      const swap = v3ABI.parseTransaction({ data: calls[0] })!;
      const params = swap.args[0];
      if (params.amountIn !== 100n || params.recipient !== receiver)
        throw Error("支付数量或收款人错误");
      if (swap.name === "exactInput") paths.push(params.path);
      const out = swap.name === "exactInput" ? 200n : 90n;
      return v3ABI.encodeFunctionResult(method, [
        [v3ABI.encodeFunctionResult(swap.name, [out])],
      ]);
    },
  } as unknown as Provider;
  const quote = await getV3Quote(
    provider,
    router,
    receiver,
    wrapped,
    a,
    b,
    100n,
    2500,
  );
  expect(quote.out).toBe(200n);
  expect(quote.fees).toEqual([2500, 2500]);
  expect(paths).toEqual([
    solidityPacked(
      ["address", "uint24", "address", "uint24", "address"],
      [a.address, 2500, wrapped, 2500, b.address],
    ),
  ]);
});
