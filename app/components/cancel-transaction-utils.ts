import { getAddress, parseUnits, toQuantity } from "ethers";
import type { RawRpc } from "./encoder-transaction-utils";

export function quantity(value: unknown): bigint {
  if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) throw new Error("RPC 返回无效数值");
  return BigInt(value);
}
export const isHash = (value: unknown): value is string => typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
const sameAddress = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
export async function assertChain(rpc: RawRpc, chainId: number) {
  if (quantity(await rpc.send("eth_chainId", [])) !== BigInt(chainId)) throw new Error("RPC 网络已变化");
}
export async function readNonce(rpc: RawRpc, account: string) {
  return quantity(await rpc.send("eth_getTransactionCount", [account, "latest"]));
}

export async function loadCancellationContext(rpc: RawRpc, chainId: number, account: string) {
  await assertChain(rpc, chainId);
  const [latest, gasPrice] = await Promise.all([
    readNonce(rpc, account),
    rpc.send("eth_gasPrice", []).then(quantity).catch(() => null),
  ]);
  await assertChain(rpc, chainId);
  return { latest, gasPrice };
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
export function buildCancellation(input: {
  account: string; chainId: number; nonce: bigint; gas: string; fee: FeeInput;
}) {
  const from = getAddress(input.account);
  if (!Number.isSafeInteger(input.chainId) || input.chainId <= 0) throw new Error("无效网络");
  const nonce = parseNonce(input.nonce.toString());
  const gas = parseNonce(input.gas);
  if (gas < 21000n) throw new Error("Gas Limit 不得低于 21000");
  const fields: Record<string, unknown> = {
    from, to: from, nonce: toQuantity(nonce), chainId: toQuantity(input.chainId),
    gas: toQuantity(gas), value: "0x0", data: "0x",
  };
  if (input.fee.mode === "dynamic") {
    const max = parseGwei(input.fee.maxFee), tip = parseGwei(input.fee.priorityFee);
    if (tip > max) throw new Error("Max Priority Fee 不得大于 Max Fee");
    fields.maxFeePerGas = toQuantity(max);
    fields.maxPriorityFeePerGas = toQuantity(tip);
    fields.accessList = [];
  } else {
    fields.gasPrice = toQuantity(parseGwei(input.fee.gasPrice));
  }
  return fields;
}

export async function submitCancellation(rpc: RawRpc, input: Parameters<typeof buildCancellation>[0], isCurrent: () => boolean) {
  const fields = buildCancellation(input);
  const account = String(fields.from);
  if (!isCurrent()) throw new Error("钱包或网络已变化");
  await assertChain(rpc, input.chainId);
  const latest = await readNonce(rpc, account);
  if (input.nonce < latest) throw new Error("此 Nonce 已被确认，请刷新");
  // EIP-7702 delegated accounts can execute code on a self-transfer.
  const code = await rpc.send("eth_getCode", [account, "latest"]);
  if (code !== "0x") throw new Error("当前地址存在合约代码，无法安全执行普通自转账取消，请使用钱包的取消功能");
  const accounts = await rpc.send("eth_accounts", []);
  if (!Array.isArray(accounts) || !sameAddress(accounts[0], account)) throw new Error("钱包账户已变化");
  await assertChain(rpc, input.chainId);
  if (!isCurrent()) throw new Error("钱包或网络已变化");
  const hash = await rpc.send("eth_sendTransaction", [fields]);
  if (!isHash(hash)) throw new Error("钱包返回无效交易哈希，请检查钱包");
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
