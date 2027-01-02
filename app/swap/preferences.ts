import { isAddress, ZeroAddress } from "ethers";

export type Version = "V2" | "V3";
export type Preset = { name: string; address: string };
export type Choice = { custom: boolean; address: string; preset: string };

export function valid(value: unknown): value is string {
  return typeof value === "string" && /^0x[\da-f]{40}$/i.test(value) &&
    isAddress(value) && value !== ZeroAddress;
}

function read(key: string) {
  return localStorage.getItem(key);
}

export function loadChoice(key: string, get = read): Choice {
  const empty = { custom: false, address: "", preset: "" };
  if (!key) return empty;
  try {
    const raw = get(key);
    // 兼容旧版本直接保存的自定义地址。
    if (valid(raw)) return { ...empty, custom: true, address: raw };
    const value = JSON.parse(raw || "{}");
    return {
      custom: value.custom === true,
      address: valid(value.address) ? value.address : "",
      preset: valid(value.preset) ? value.preset : "",
    };
  } catch {
    return empty;
  }
}

export function selectedPreset(list: Preset[], choice: Choice) {
  return list.find(item => item.address.toLowerCase() === choice.preset.toLowerCase()) ?? list[0];
}

export function savedTokens(key: string, get = read): string[] {
  if (!key) return [];
  try {
    const list: unknown = JSON.parse(get(key) || "[]");
    if (!Array.isArray(list)) return [];
    const addresses = list.map(item => typeof item === "string" ? item : item?.address);
    return [...new Set(addresses.filter(valid).map(a => a.toLowerCase()))];
  } catch {
    return [];
  }
}
