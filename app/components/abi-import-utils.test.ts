import { describe, expect, test } from "bun:test";
import { parseAbiFile } from "./abi-import-utils";

const abi = ["function balanceOf(address account) view returns (uint256)", "function transfer(address to,uint256 amount) returns(bool)"];

describe("ABI file import", () => {
  test("uses the filename and normalizes a plain ABI array", () => {
    const result = parseAbiFile(JSON.stringify(abi), " ERC20.json");
    expect(result.name).toBe("ERC20");
    expect(JSON.parse(result.abi)).toEqual(abi);
  });
  test("accepts Foundry and Hardhat artifacts without retaining bytecode", () => {
    const result = parseAbiFile(JSON.stringify({ abi, bytecode: "0x6000" }), "Token.abi.json");
    expect(JSON.parse(result.abi)).toEqual(abi);
    expect(result.abi).not.toContain("bytecode");
  });
  test("accepts JSON object ABI entries and Etherscan result wrappers", () => {
    const objectAbi = [{ type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{type:"address"}] }];
    expect(JSON.parse(parseAbiFile(JSON.stringify({ result: JSON.stringify(objectAbi) }), "Token.json").abi)).toEqual(objectAbi);
  });
  test("rejects malformed, empty and unrelated files before anything is saved", () => {
    for (const value of ["", "{oops", "[]", '{"name":"unrelated"}', '["not a valid ABI"]', '[{}]']) {
      expect(() => parseAbiFile(value, "bad.json")).toThrow();
    }
  });
});
