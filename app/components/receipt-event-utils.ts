import { AbiCoder, EventFragment, Indexed, Interface } from "ethers";
import type { SavedAbi } from "./abi-manager-utils";

export type ReceiptLog = {
  index: number;
  address: string;
  topics: readonly string[];
  data: string;
};

export type ReceiptLike = {
  hash: string;
  blockNumber: number;
  status: number | null;
  logs: readonly ReceiptLog[];
};

type ReceiptProvider = {
  send(method: string, params: []): Promise<unknown>;
  getTransactionReceipt(hash: string): Promise<ReceiptLike | null>;
};

export async function fetchEventReceipt(provider: ReceiptProvider, chainId: number, input: string) {
  const hash = input.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("请输入有效的 32 字节交易哈希 (0x...)");
  const assertNetwork = async () => {
    const actual = await provider.send("eth_chainId", []);
    if (typeof actual !== "string" || !/^0x[0-9a-fA-F]+$/.test(actual) || BigInt(actual) !== BigInt(chainId)) {
      throw new Error("钱包网络已切换，请在当前网络重新查询");
    }
  };
  await assertNetwork();
  const receipt = await provider.getTransactionReceipt(hash);
  await assertNetwork();
  if (!receipt) throw new Error("当前网络未找到交易回执，交易可能尚未确认，或交易哈希属于其他网络");
  if (receipt.hash.toLowerCase() !== hash.toLowerCase()) throw new Error("RPC 返回的交易哈希不匹配");
  return receipt;
}

type EventCandidate = {
  fragment: EventFragment;
  iface: Interface;
  abiNames: string[];
};

type EventMatch = {
  name: string;
  signature: string;
  abiNames: string[];
  args: { name: string; type: string; indexed: boolean; value: unknown }[];
};

export type DecodedReceiptLog = ReceiptLog & {
  matches: EventMatch[];
  status: "decoded" | "ambiguous" | "unmatched" | "invalid";
};

function displayValue(value: unknown): unknown {
  if (Indexed.isIndexed(value)) return { hash: value.hash, note: "indexed 动态值仅保留哈希" };
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return Array.from(value, displayValue);
  return value;
}

// Topic0 identifies a signature, not the indexed layout or emitting contract.
// Group equivalent ABI definitions but retain genuinely different layouts.
export function decodeReceiptLogs(logs: readonly ReceiptLog[], savedAbis: readonly SavedAbi[]) {
  const byTopic = new Map<string, Map<string, EventCandidate>>();
  const invalidAbiNames: string[] = [];
  for (const item of savedAbis) {
    try {
      const parsed: unknown = JSON.parse(item.abi);
      if (!Array.isArray(parsed)) throw new Error("Invalid ABI");
      const iface = new Interface(parsed);
      for (const fragment of iface.fragments) {
        if (fragment.type !== "event") continue;
        const event = fragment as EventFragment;
        if (event.anonymous) continue;
        const topic = event.topicHash.toLowerCase();
        const key = event.format("sighash") + ":" + event.inputs.map((input) => input.indexed ? "1" : "0").join("");
        const layouts = byTopic.get(topic) ?? new Map<string, EventCandidate>();
        byTopic.set(topic, layouts);
        const existing = layouts.get(key);
        if (existing) {
          if (!existing.abiNames.includes(item.name)) existing.abiNames.push(item.name);
        } else {
          layouts.set(key, { fragment: event, iface, abiNames: [item.name] });
        }
      }
    } catch {
      invalidAbiNames.push(item.name);
    }
  }

  const coder = AbiCoder.defaultAbiCoder();
  const decodedLogs: DecodedReceiptLog[] = logs.map((log) => {
    const candidates = log.topics[0] ? byTopic.get(log.topics[0].toLowerCase()) : undefined;
    const matches: EventMatch[] = [];
    for (const candidate of candidates?.values() ?? []) {
      const { fragment, iface, abiNames } = candidate;
      if (log.topics.length !== 1 + fragment.inputs.filter((input) => input.indexed).length) continue;
      try {
        const args = iface.decodeEventLog(fragment, log.data, log.topics);
        const dataInputs = fragment.inputs.filter((input) => !input.indexed);
        const dataValues = fragment.inputs.flatMap((input, index) => input.indexed ? [] : [args[index]]);
        // Reject trailing bytes and noncanonical layouts rather than report a false match.
        if (coder.encode(dataInputs, dataValues).toLowerCase() !== log.data.toLowerCase()) continue;
        const indexedInputs = fragment.inputs.filter((input) => input.indexed);
        const indexedValues = fragment.inputs.flatMap((input, index) => input.indexed ? [args[index]] : []);
        if (indexedInputs.some((input, index) => !Indexed.isIndexed(indexedValues[index]) &&
          coder.encode([input], [indexedValues[index]]).toLowerCase() !== log.topics[index + 1].toLowerCase())) continue;
        matches.push({
          name: fragment.name,
          signature: fragment.format("sighash"),
          abiNames,
          args: fragment.inputs.map((input, index) => ({
            name: input.name || `参数 ${index + 1}`,
            type: input.format("sighash"),
            indexed: Boolean(input.indexed),
            value: displayValue(args[index]),
          })),
        });
      } catch {
        // One malformed log or ABI candidate must not abort the other events.
      }
    }
    return {
      ...log,
      matches,
      status: matches.length > 1 ? "ambiguous" : matches.length === 1 ? "decoded" : candidates?.size ? "invalid" : "unmatched",
    };
  });
  return { logs: decodedLogs, invalidAbiNames };
}
