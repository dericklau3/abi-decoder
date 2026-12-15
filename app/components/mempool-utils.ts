import { formatUnits, getAddress, parseUnits, toQuantity } from "ethers";
import type { RawRpc } from "./encoder-transaction-utils";

export type PendingTransaction = {
  hash: string; from: string; to: string | null; nonce: bigint; gas: bigint;
  value: string; data: string; type: bigint; gasPrice: bigint;
  maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint;
  accessList?: unknown[]; queued: boolean; seenAt?: number;
};

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
export function quantity(value: unknown): bigint {
  if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) throw new Error("RPC 返回无效数值");
  return BigInt(value);
}
export const isHash = (value: unknown): value is string => typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
const sameAddress = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
const dataHex = (value: unknown): value is string => typeof value === "string" && /^0x(?:[0-9a-f]{2})*$/i.test(value);

export function parsePending(value: unknown, account: string, queued = false): PendingTransaction | null {
  const t = record(value);
  if (!t || !isHash(t.hash) || !sameAddress(t.from, account) || t.blockNumber != null || t.blockHash != null) return null;
  try {
    const from = getAddress(String(t.from));
    const to = t.to == null ? null : getAddress(String(t.to));
    const data = t.input ?? t.data;
    if (!dataHex(data)) return null;
    const type = t.type == null ? (t.maxFeePerGas != null ? 2n : 0n) : quantity(t.type);
    return {
      hash: t.hash, from, to, nonce: quantity(t.nonce), gas: quantity(t.gas),
      value: toQuantity(quantity(t.value)), data, type,
      gasPrice: quantity(t.gasPrice ?? t.maxFeePerGas),
      maxFeePerGas: t.maxFeePerGas == null ? undefined : quantity(t.maxFeePerGas),
      maxPriorityFeePerGas: t.maxPriorityFeePerGas == null ? undefined : quantity(t.maxPriorityFeePerGas),
      accessList: Array.isArray(t.accessList) ? t.accessList : undefined, queued,
    };
  } catch { return null; }
}

export function parsePool(value: unknown, account: string): PendingTransaction[] {
  const root = record(value);
  if (!root || !record(root.pending) || !record(root.queued)) throw new Error("不支持地址交易池查询");
  const out: PendingTransaction[] = [];
  for (const kind of ["pending", "queued"] as const) {
    for (const entry of Object.values(record(root[kind])!)) {
      for (const candidate of Array.isArray(entry) ? entry : [entry]) {
        const tx = parsePending(candidate, account, kind === "queued");
        if (tx) out.push(tx);
      }
    }
  }
  return out;
}

type TrackedHash = { hash: string; time: number };
const storageKey = (chainId: number, account: string) => "chainbox:mempool:" + chainId + ":" + account.toLowerCase();
export function trackedHashes(chainId: number, account: string): TrackedHash[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(storageKey(chainId, account)) ?? "[]");
    if (!Array.isArray(values)) return [];
    return values.filter((v): v is TrackedHash => Boolean(record(v) && isHash(v.hash) && typeof v.time === "number")).slice(0, 40);
  } catch { return []; }
}
export function rememberPendingHash(chainId: number, account: string, hash: string) {
  if (!isHash(hash)) return;
  try {
    const old = trackedHashes(chainId, account);
    localStorage.setItem(storageKey(chainId, account), JSON.stringify([{ hash, time: Date.now() }, ...old.filter((v) => v.hash.toLowerCase() !== hash.toLowerCase())].slice(0, 40)));
  } catch { /* Storage may be disabled. */ }
}
function forgetHashes(chainId: number, account: string, hashes: Set<string>) {
  if (!hashes.size) return;
  try {
    localStorage.setItem(storageKey(chainId, account), JSON.stringify(trackedHashes(chainId, account).filter((v) => !hashes.has(v.hash.toLowerCase()))));
  } catch { /* Storage may be disabled. */ }
}

export async function assertChain(rpc: RawRpc, chainId: number) {
  if (quantity(await rpc.send("eth_chainId", [])) !== BigInt(chainId)) throw new Error("RPC 网络已变化");
}
export async function readNonce(rpc: RawRpc, account: string, tag: "latest" | "pending" = "latest") {
  return quantity(await rpc.send("eth_getTransactionCount", [account, tag]));
}

export async function loadMempool(rpc: RawRpc, chainId: number, account: string, includeBlock: boolean, walletRpc?: RawRpc) {
  await assertChain(rpc, chainId);
  const [latest, pendingResult, priceResult] = await Promise.all([
    readNonce(rpc, account),
    readNonce(rpc, account, "pending").catch(() => null),
    rpc.send("eth_gasPrice", []).then(quantity).catch(() => null),
  ]);
  const found = new Map<string, PendingTransaction>();
  let poolSupported = false;
  let blockSupported = false;
  function add(tx: PendingTransaction | null) {
    if (tx && tx.nonce >= latest) found.set(tx.hash.toLowerCase(), tx);
  }
  try {
    const list = parsePool(await rpc.send("txpool_contentFrom", [account]), account);
    list.forEach(add);
    poolSupported = true;
  } catch {
    if (walletRpc && walletRpc !== rpc) {
      try {
        await assertChain(walletRpc, chainId);
        const list = parsePool(await walletRpc.send("txpool_contentFrom", [account]), account);
        await assertChain(walletRpc, chainId);
        list.forEach(add);
        poolSupported = true;
      } catch { /* Not every node exposes txpool. */ }
    }
  }
  if (!poolSupported && includeBlock) {
    try {
      const block = record(await rpc.send("eth_getBlockByNumber", ["pending", true]));
      if (block && Array.isArray(block.transactions)) {
        block.transactions.forEach((tx) => add(parsePending(tx, account)));
        blockSupported = true;
      }
    } catch { /* Partial fallback only. */ }
  }
  const tracked = trackedHashes(chainId, account);
  const done = new Set<string>();
  await Promise.all(tracked.map(async (item) => {
    try {
      const key = item.hash.toLowerCase();
      if (found.has(key)) { found.get(key)!.seenAt = item.time; return; }
      const raw = await rpc.send("eth_getTransactionByHash", [item.hash]);
      const t = record(raw);
      if (t && (t.blockNumber != null || (sameAddress(t.from, account) && quantity(t.nonce) < latest))) {
        done.add(key); return;
      }
      const tx = parsePending(raw, account);
      if (tx) add({ ...tx, seenAt: item.time });
    } catch { /* A missing hash is not proof of cancellation. */ }
  }));
  await assertChain(rpc, chainId);
  forgetHashes(chainId, account, done);
  return {
    latest, pending: pendingResult, gasPrice: priceResult, poolSupported, blockSupported,
    rows: [...found.values()].sort((a, b) => a.nonce < b.nonce ? -1 : a.nonce > b.nonce ? 1 : a.hash.localeCompare(b.hash)),
  };
}

export type FeeInput = { mode: "legacy" | "dynamic"; gasPrice: string; maxFee: string; priorityFee: string };
export function bumpFee(old: bigint, percent: number) {
  const raised = (old * BigInt(100 + percent) + 99n) / 100n;
  return raised > old ? raised : old + 1n;
}
export function parseGwei(value: string) {
  if (!/^\d+(\.\d+)?$/.test(value.trim())) throw new Error("Gas Price 必须是正数");
  const result = parseUnits(value.trim(), 9);
  if (result <= 0n || result >= 2n ** 256n) throw new Error("Gas 费用超出范围");
  return result;
}
export function parseNonce(value: string) {
  if (!/^\d+$/.test(value.trim())) throw new Error("Nonce 必须为非负整数");
  const n = BigInt(value.trim());
  if (n >= 2n ** 64n - 1n) throw new Error("Nonce 超出范围");
  return n;
}
export function buildReplacement(input: {
  account: string; chainId: number; nonce: bigint; gas: string; fee: FeeInput;
  action: "cancel" | "speed"; original?: PendingTransaction;
}) {
  const from = getAddress(input.account);
  if (!Number.isSafeInteger(input.chainId) || input.chainId <= 0) throw new Error("无效网络");
  const nonce = parseNonce(input.nonce.toString());
  const original = input.original;
  if (original && (!sameAddress(original.from, from) || original.nonce !== nonce)) throw new Error("原交易账户或 Nonce 不匹配");
  if (original && ![0n, 1n, 2n].includes(original.type)) throw new Error("暂不支持替换此交易类型，请在钱包中操作");
  if (input.action === "speed" && !original) throw new Error("缺少原交易");
  const gas = parseNonce(input.gas);
  if (gas < 21000n) throw new Error("Gas Limit 不得低于 21000");
  const fields: Record<string, unknown> = {
    from, nonce: toQuantity(nonce), chainId: toQuantity(input.chainId),
    gas: toQuantity(gas), to: input.action === "cancel" ? from : original!.to,
    value: input.action === "cancel" ? "0x0" : original!.value,
    data: input.action === "cancel" ? "0x" : original!.data,
  };
  if (fields.to === null) delete fields.to; // contract deployment
  if (input.fee.mode === "dynamic") {
    if (original && original.type !== 2n) throw new Error("必须保留原交易费用类型");
    const max = parseGwei(input.fee.maxFee), tip = parseGwei(input.fee.priorityFee);
    if (tip > max) throw new Error("Max Priority Fee 不得大于 Max Fee");
    if (original && (max <= (original.maxFeePerGas ?? original.gasPrice) || tip <= (original.maxPriorityFeePerGas ?? 0n))) throw new Error("两项 EIP-1559 费用均须高于原交易");
    // Fee fields identify EIP-1559 without an explicit type hint.
    fields.maxFeePerGas = toQuantity(max);
    fields.maxPriorityFeePerGas = toQuantity(tip);
    fields.accessList = input.action === "speed" ? original?.accessList ?? [] : [];
  } else {
    if (original?.type === 2n) throw new Error("必须提高原交易的两项 EIP-1559 费用");
    const price = parseGwei(input.fee.gasPrice);
    if (original && price <= original.gasPrice) throw new Error("Gas Price 必须高于原交易");
    fields.gasPrice = toQuantity(price);
    if (original?.type === 1n && input.action === "speed") {
      fields.type = "0x1"; fields.accessList = original.accessList ?? [];
    } // Omit explicit type for ordinary legacy requests.
  }
  return fields;
}

export async function submitReplacement(rpc: RawRpc, input: Parameters<typeof buildReplacement>[0], isCurrent: () => boolean, onRequest?: (fields: Record<string, unknown>) => void) {
  const fields = buildReplacement(input);
  const account = String(fields.from);
  if (!isCurrent()) throw new Error("钱包或网络已变化");
  await assertChain(rpc, input.chainId);
  const latest = await readNonce(rpc, account);
  if (input.nonce < latest) throw new Error("此 Nonce 已被确认，请刷新");
  if (input.original) {
    const receipt = await rpc.send("eth_getTransactionReceipt", [input.original.hash]);
    if (receipt !== null) throw new Error("原交易已上链，无法替换");
  }
  if (input.action === "cancel") {
    // EIP-7702 delegated accounts can execute code on a self-transfer.
    const code = await rpc.send("eth_getCode", [account, "latest"]);
    if (code !== "0x") throw new Error("当前地址存在合约代码，无法安全执行普通自转账取消，请使用钱包的取消功能");
  }
  const accounts = await rpc.send("eth_accounts", []);
  if (!Array.isArray(accounts) || !sameAddress(accounts[0], account)) throw new Error("钱包账户已变化");
  await assertChain(rpc, input.chainId);
  if (!isCurrent()) throw new Error("钱包或网络已变化");
  onRequest?.(structuredClone(fields));
  const hash = await rpc.send("eth_sendTransaction", [fields]);
  if (!isHash(hash)) throw new Error("钱包返回无效交易哈希，请检查钱包");
  rememberPendingHash(input.chainId, account, hash);
  return hash;
}

/** Use the connected connector's original EIP-1193 provider, not a global
 * injected provider that might belong to a different wallet. */
export function directWalletRpc(provider: unknown): RawRpc {
  if (!provider || typeof provider !== "object" || !("request" in provider) || typeof provider.request !== "function") {
    throw new Error("当前钱包未提供原始 EIP-1193 request 接口");
  }
  const raw = provider as { request: (args: { method: string; params: unknown[] }) => Promise<unknown> };
  return { send: (method, params) => raw.request({ method, params }) };
}

export type BroadcastComparison = {
  status: "match" | "mismatch" | "incomplete";
  fields: { name: string; requested: string; actual: string; state: "match" | "mismatch" | "unknown" }[];
};

export function compareBroadcast(request: Record<string, unknown>, actual: unknown, hash: string): BroadcastComparison | null {
  if (actual === null) return null;
  const tx = record(actual);
  if (!tx || !isHash(tx.hash) || tx.hash.toLowerCase() !== hash.toLowerCase()) throw new Error("RPC 返回的交易 Hash 不匹配");
  const keys = ["nonce", "gasPrice", "maxFeePerGas", "maxPriorityFeePerGas", "gas", "value", "from", "to", "data", "type", "chainId"];
  const fields: BroadcastComparison["fields"] = [];
  for (const key of keys) {
    if (!(key in request)) continue;
    const expected = request[key];
    const received = key === "data" ? tx.input ?? tx.data : tx[key];
    if (key === "chainId" && received == null) continue; // chain is checked against the RPC separately
    let state: "match" | "mismatch" | "unknown" = "unknown";
    let requested = String(expected), actualText = received == null ? "未返回" : String(received);
    const numeric = !["from", "to", "data"].includes(key);
    if (numeric) {
      try {
        const n = quantity(expected);
        requested = n.toString();
        if (["gasPrice", "maxFeePerGas", "maxPriorityFeePerGas"].includes(key)) requested = formatUnits(n, 9) + " Gwei";
        if (received != null) {
          const m = quantity(received);
          actualText = ["gasPrice", "maxFeePerGas", "maxPriorityFeePerGas"].includes(key) ? formatUnits(m, 9) + " Gwei" : m.toString();
          state = n === m ? "match" : "mismatch";
        }
      } catch { /* Malformed fields are unknown, never a match. */ }
    } else if (typeof received === "string" && typeof expected === "string") {
      state = received.toLowerCase() === expected.toLowerCase() ? "match" : "mismatch";
    }
    fields.push({ name: key, requested, actual: actualText, state });
  }
  // A wallet can convert the requested legacy transaction into type 2.
  // Its effective gasPrice is not the same as a fixed legacy gas price.
  if ("gasPrice" in request && (tx.maxFeePerGas != null || tx.type === "0x2")) {
    fields.push({ name: "费用类型", requested: "Legacy / Gas Price", actual: "EIP-1559 / 动态费用", state: "mismatch" });
  }
  return { status: fields.some((f) => f.state === "mismatch") ? "mismatch" : fields.some((f) => f.state === "unknown") ? "incomplete" : "match", fields };
}

export async function readBroadcast(rpc: RawRpc, chainId: number, hash: string, request: Record<string, unknown>) {
  await assertChain(rpc, chainId);
  const tx = await rpc.send("eth_getTransactionByHash", [hash]);
  await assertChain(rpc, chainId);
  return compareBroadcast(request, tx, hash);
}
