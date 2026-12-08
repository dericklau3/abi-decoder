import { describe, expect, test } from "bun:test";
import { AbiCoder, Interface } from "ethers";
import { decodeTransactionInput } from "./transaction-decoder-utils";

const abi = ["function transfer(address to,uint256 amount)", "function approve(address spender,uint256 amount)"];
const address = "0x6fcf125512859f42b6eeb0b17109fbb412be9044";
const payload = AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [address, 10n ** 18n]);

describe("transaction decoding input", () => {
  test("missing selector requests complete calldata", () => {
    expect(() => decodeTransactionInput({ abi, data: payload })).toThrow("请粘贴完整 Calldata");
  });
  test("matches the function by selector when multiple functions have the same input types", () => {
    const iface = new Interface(abi);
    for (const name of ["transfer", "approve"]) {
      const result = decodeTransactionInput({ abi, data: iface.encodeFunctionData(name, [address, 10n ** 18n]) });
      expect(result.fragment.name).toBe(name);
      expect(result.args[0].toLowerCase()).toBe(address);
      expect(result.args[1]).toBe(10n ** 18n);
    }
  });
  test("normalizes copied whitespace and missing hex prefix", () => {
    const data = new Interface(abi).encodeFunctionData("transfer", [address, 5]);
    expect(decodeTransactionInput({ abi, data: ` ${data.slice(2,10)}\n${data.slice(10)} ` }).args[1]).toBe(5n);
  });
  test("rejects unknown selectors, malformed hex and truncated calldata", () => {
    expect(() => decodeTransactionInput({ abi, data: `0x12345678${payload.slice(2)}` })).toThrow("0x12345678");
    expect(() => decodeTransactionInput({ abi, data: "0xzz" })).toThrow("十六进制");
    expect(() => decodeTransactionInput({ abi, data: "0x123" })).toThrow("十六进制");
    expect(() => decodeTransactionInput({ abi, data: "0x01" })).toThrow("至少需要 4 字节");
    expect(() => decodeTransactionInput({ abi, data: "0xa9059cbb01" })).toThrow();
  });
  test("decodes zero-argument calldata", () => {
    const ownerAbi = ["function owner() view returns(address)"];
    const data = new Interface(ownerAbi).encodeFunctionData("owner");
    expect(decodeTransactionInput({ abi: ownerAbi, data }).args.length).toBe(0);
  });
});
