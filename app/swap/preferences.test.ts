import { expect, test } from "bun:test";
import { loadChoice, savedTokens, selectedPreset, valid } from "./preferences";

const a = "0x" + "ab".repeat(20);
const b = "0x" + "12".repeat(20);
const zero = "0x" + "00".repeat(20);

test("legacy custom routers and independent chain/version settings", () => {
  const get = (key: string) => key === "97:V2" ? a : null;
  expect(loadChoice("97:V2", get)).toEqual({ custom: true, address: a, preset: "" });
  expect(loadChoice("97:V3", get).custom).toBe(false);
  expect(loadChoice("56:V2", get).custom).toBe(false);
});

test("default selection retains custom address and resolves only configured presets", () => {
  const value = { custom: false, address: a, preset: b };
  const choice = loadChoice("97:V2", () => JSON.stringify(value));
  const first = { name: "A", address: a };
  const second = { name: "B", address: b };
  expect(choice).toEqual(value);
  expect(selectedPreset([first, second], choice)).toEqual(second);
  expect(selectedPreset([first], choice)).toEqual(first);
  expect(selectedPreset([], choice)).toBeUndefined();
});

test("saved token addresses are scoped, validated and deduplicated", () => {
  const get = (key: string) => key === "97"
    ? JSON.stringify([a, { address: a.toUpperCase().replace("0X", "0x") }, zero, null, b])
    : null;
  expect(savedTokens("97", get)).toEqual([a, b]);
  expect(savedTokens("56", get)).toEqual([]);
  expect(valid(zero)).toBe(false);
  expect(valid("0x123")).toBe(false);
});

test("corrupt or unavailable storage does not block swap", () => {
  expect(savedTokens("97", () => "{")).toEqual([]);
  expect(loadChoice("key", () => { throw Error("blocked"); }).address).toBe("");
});
