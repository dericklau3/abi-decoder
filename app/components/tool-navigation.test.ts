import { describe, expect, test } from "bun:test";
import { getToolForPath, tools } from "./tool-navigation";

describe("Chainbox navigation", () => {
  test("旧页面都能归入对应的合并入口", () => {
    for (const [path, id] of [
      ["/", "codec"], ["/transaction-encoder/", "codec"],
      ["/abi-manager", "abi"], ["/abi-selectors", "abi"],
      ["/proxy-lookup/", "inspect"], ["/storage-layout", "inspect"],
      ["/address", "convert"], ["/contract-address", "convert"],
      ["/contract-interaction", "contract"], ["/relationship", "relationship"],
    ]) expect(getToolForPath(path)?.id).toBe(id);
  });
  test("未知网址不会误选工具，导航恰好十个入口", () => {
    expect(getToolForPath("/unknown")).toBeUndefined();
    expect(tools).toHaveLength(10);
    expect(new Set(tools.map(({ href }) => href)).size).toBe(10);
  });
});
