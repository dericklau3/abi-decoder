import { describe, expect, test } from "bun:test";
import { Interface } from "ethers";
import { legacyUniswapV3RouterAbi } from "./default-abis";

import {
  deleteSavedAbi,
  hasDuplicateAbiName,
  isDefaultAbiName,
  loadSavedAbis,
  normalizeSavedAbiList,
  upsertSavedAbiByName,
} from "./abi-manager-utils";

describe("abi-manager-utils", () => {
  const savedAbis = [
    { name: "ERC20", abi: "[]" },
    { name: "NodeNft", abi: "[{}]" },
  ];

  test("detects duplicate ABI names", () => {
    expect(hasDuplicateAbiName(savedAbis, "NodeNft")).toBe(true);
  });

  test("allows updating the selected ABI with its current name", () => {
    expect(hasDuplicateAbiName(savedAbis, "NodeNft", 1)).toBe(false);
  });

  test("trims names before checking duplicates", () => {
    expect(hasDuplicateAbiName(savedAbis, "  ERC20  ")).toBe(true);
  });

  test("normalizes poisoned saved ABI entries", () => {
    expect(
      normalizeSavedAbiList([
        { name: "ERC20", abi: "[]" },
        { name: { value: "bad" }, abi: "[]" },
        { name: "missing abi" },
        null,
      ]),
    ).toEqual([{ name: "ERC20", abi: "[]" }]);
  });

  test("rejects non-array saved ABI storage values", () => {
    expect(normalizeSavedAbiList({ name: "ERC20", abi: "[]" })).toEqual([]);
  });

  test("replaces an ABI with the same trimmed name and keeps its position", () => {
    const result = upsertSavedAbiByName(savedAbis, {
      name: "  ERC20  ",
      abi: '[{"type":"function","name":"balanceOf"}]',
    });

    expect(result).toEqual({
      abiList: [
        { name: "ERC20", abi: '[{"type":"function","name":"balanceOf"}]' },
        { name: "NodeNft", abi: "[{}]" },
      ],
      index: 0,
      replaced: true,
    });
  });

  test("appends an ABI when no saved ABI has the same name", () => {
    const result = upsertSavedAbiByName(savedAbis, {
      name: "Vault",
      abi: "[{}]",
    });

    expect(result).toEqual({
      abiList: [
        { name: "ERC20", abi: "[]" },
        { name: "NodeNft", abi: "[{}]" },
        { name: "Vault", abi: "[{}]" },
      ],
      index: 2,
      replaced: false,
    });
  });
});

describe("default ABI migration", () => {
  const makeStorage = (initial: Record<string, string> = {}) => {
    const data = new Map(Object.entries(initial));
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
    };
  };
  const names = ["ERC20", "ERC721", "UniswapV2Router", "UniswapV3Router"];

  test("seeds four valid JSON ABIs and known selectors", () => {
    const list = loadSavedAbis(makeStorage());
    expect(list.map((item) => item.name)).toEqual(names);
    const [erc20, erc721, v2, v3] = list.map((item) => new Interface(JSON.parse(item.abi)));
    expect(erc20.getFunction("transfer")?.selector).toBe("0xa9059cbb");
    expect(erc721.getFunction("safeTransferFrom(address,address,uint256)")?.selector).toBe("0x42842e0e");
    expect(erc721.getFunction("safeTransferFrom(address,address,uint256,bytes)")?.selector).toBe("0xb88d4fde");
    expect(erc721.getEvent("Transfer")?.inputs[2].indexed).toBe(true);
    expect(v2.getFunction("swapExactTokensForTokens")?.selector).toBe("0x38ed1739");
    expect(v2.getFunction("getAmountsOut")?.selector).toBe("0xd06ca61f");
    expect(v3.getFunction("exactInputSingle")?.selector).toBe("0x04e45aaf");
    expect(v3.getFunction("exactInput")?.selector).toBe("0xb858183f");
    expect(v3.getFunction("multicall(bytes[])")?.selector).toBe("0xac9650d8");
    expect(v3.getFunction("multicall(uint256,bytes[])")?.selector).toBe("0x5ae401dc");
    expect(v3.getFunction("multicall(bytes32,bytes[])")?.selector).toBe("0x1f0464d1");
    expect(v3.fragments.filter((item) => item.type === "function").length).toBe(39);
    expect(v3.getFunction("checkOracleSlippage(bytes,uint24,uint32)")).not.toBeNull();
    expect(v3.getFunction("exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))")).toBeNull();
  });

  test("preserves existing ABI names, content and current selection", () => {
    const old = [{ name: "ERC20", abi: "[]" }, { name: "Vault", abi: "[{}]" }];
    const storage = makeStorage({ abiList: JSON.stringify(old), currentAbi: "[{}]" });
    const list = loadSavedAbis(storage);
    expect(list.filter((item) => item.name === "ERC20")).toEqual([old[0]]);
    expect(list.slice(-2)).toEqual(old);
    expect(list.length).toBe(5);
    expect(storage.getItem("currentAbi")).toBe("[{}]");
    expect(loadSavedAbis(storage)).toEqual(list);
  });

  test("restores missing defaults even for previously seeded browsers", () => {
    const storage = makeStorage({ "chainbox:default-abis:v1": "1" });
    const original = loadSavedAbis(storage);
    const list = original.filter((item) => item.name !== "ERC721");
    storage.setItem("abiList", JSON.stringify(list));
    expect(loadSavedAbis(storage)).toEqual([original[1], ...list]);
  });

  test("protects all four defaults but permits deleting custom ABIs", () => {
    const list = [...loadSavedAbis(makeStorage()), { name: "Vault", abi: "[]" }];
    for (let index = 0; index < names.length; index += 1) {
      expect(isDefaultAbiName(list[index].name)).toBe(true);
      expect(deleteSavedAbi(list, index)).toBe(list);
    }
    expect(isDefaultAbiName("Vault")).toBe(false);
    expect(deleteSavedAbi(list, 4)).toEqual(list.slice(0, 4));
    expect(deleteSavedAbi(list, -1)).toBe(list);
    expect(isDefaultAbiName(" ERC20 ")).toBe(true);
  });

  test("upgrades only the unchanged legacy V3 default and its current selection", () => {
    const old = { name: "UniswapV3Router", abi: legacyUniswapV3RouterAbi };
    const storage = makeStorage({
      abiList: JSON.stringify([old, { name: "Vault", abi: "[]" }]),
      currentAbi: old.abi,
      "chainbox:default-abis:v1": "1",
    });
    const list = loadSavedAbis(storage);
    expect(list.length).toBe(5);
    const router = list.find((item) => item.name === "UniswapV3Router")!;
    expect(new Interface(router.abi).getFunction("exactInputSingle")?.selector).toBe("0x04e45aaf");
    expect(storage.getItem("currentAbi")).toBe(router.abi);
    expect(list[4]).toEqual({ name: "Vault", abi: "[]" });
    expect(loadSavedAbis(storage)).toEqual(list);
  });

  test("preserves custom V3 content and restores deleted V3 defaults", () => {
    const custom = [{ name: "UniswapV3Router", abi: "[]" }];
    const storage = makeStorage({ abiList: JSON.stringify(custom), "chainbox:default-abis:v1": "1" });
    expect(loadSavedAbis(storage).filter((item) => item.name === "UniswapV3Router")).toEqual(custom);
    expect(loadSavedAbis(makeStorage({ abiList: "[]", "chainbox:default-abis:v1": "1" })).map((item) => item.name)).toEqual(names);
  });

  test("recovers from malformed storage", () => {
    expect(loadSavedAbis(makeStorage({ abiList: "invalid" })).map((item) => item.name)).toEqual(names);
  });
});
