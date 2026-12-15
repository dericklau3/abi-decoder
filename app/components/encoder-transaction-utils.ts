import { getAddress, parseUnits, toQuantity, ZeroAddress } from "ethers";

export type RawRpc = {
  send(method: string, params: unknown[]): Promise<unknown>;
};

export type RawTransaction = {
  chainId: number;
  from: string;
  to: string;
  data: string;
  value: string;
  gas?: string;
};

export function buildRawTransaction(input: {
  chainId: number;
  account: string;
  to: string;
  data: string;
  value: string;
  decimals: number;
  gas: string;
}): RawTransaction {
  if (!Number.isSafeInteger(input.chainId) || input.chainId <= 0) throw new Error("无效的网络");
  const from = getAddress(input.account);
  const to = getAddress(input.to.trim());
  if (to === ZeroAddress) throw new Error("目标合约不能为零地址");
  if (!/^0x[0-9a-fA-F]{8}([0-9a-fA-F]{2})*$/.test(input.data)) {
    throw new Error("请生成包含 Selector 的完整 Calldata");
  }
  const amount = input.value.trim() || "0";
  if (!/^\d+(\.\d+)?$/.test(amount)) throw new Error("Value 必须为非负十进制数字");
  const value = parseUnits(amount, input.decimals);
  if (value >= 2n ** 256n) throw new Error("Value 超出范围");
  const gas = input.gas.trim();
  if (gas && (!/^\d+$/.test(gas) || BigInt(gas) <= 0n || BigInt(gas) >= 2n ** 64n)) {
    throw new Error("Gas Limit 必须为有效的正整数");
  }
  return { chainId: input.chainId, from, to, data: input.data.toLowerCase(), value: toQuantity(value), ...(gas ? { gas: toQuantity(BigInt(gas)) } : {}) };
}

function rpcFields(tx: RawTransaction, gas = tx.gas) {
  return { from: tx.from, to: tx.to, data: tx.data, value: tx.value, ...(gas ? { gas } : {}) };
}

export async function assertRawWallet(rpc: RawRpc, tx: RawTransaction) {
  const chain = await rpc.send("eth_chainId", []);
  const accounts = await rpc.send("eth_accounts", []);
  if (typeof chain !== "string" || !/^0x[0-9a-f]+$/i.test(chain) || BigInt(chain) !== BigInt(tx.chainId)) {
    throw new Error("钱包网络已变化，请确认当前网络");
  }
  if (!Array.isArray(accounts) || typeof accounts[0] !== "string" || accounts[0].toLowerCase() !== tx.from.toLowerCase()) {
    throw new Error("钱包账户已变化，请确认当前账户");
  }
}

export async function simulateRawTransaction(rpc: RawRpc, tx: RawTransaction): Promise<{ gas: string; estimate: bigint; returnData: string }> {
  await assertRawWallet(rpc, tx);
  const code = await rpc.send("eth_getCode", [tx.to, "latest"]);
  if (typeof code !== "string" || !/^0x(?:[0-9a-fA-F]{2})+$/.test(code)) {
    throw new Error("当前网络的目标地址没有合约代码");
  }
  const result = await rpc.send("eth_estimateGas", [rpcFields(tx)]);
  if (typeof result !== "string" || !/^0x[0-9a-f]+$/i.test(result) || BigInt(result) <= 0n) {
    throw new Error("RPC 返回无效的 Gas 估算");
  }
  const estimate = BigInt(result);
  // Auto mode adds a 20% buffer; custom gas remains exactly as entered.
  const gas = tx.gas ?? toQuantity((estimate * 120n + 99n) / 100n);
  if (BigInt(gas) < estimate) throw new Error("自定义 Gas Limit 低于估算值");
  const returnData = await rpc.send("eth_call", [rpcFields(tx, gas), "latest"]);
  if (typeof returnData !== "string" || !/^0x(?:[0-9a-fA-F]{2})*$/.test(returnData)) {
    throw new Error("RPC 返回无效的模拟结果");
  }
  await assertRawWallet(rpc, tx);
  return { gas, estimate, returnData };
}

export async function sendRawTransaction(
  rpc: RawRpc,
  tx: RawTransaction,
  isCurrent: () => boolean,
): Promise<string> {
  if (!isCurrent()) throw new Error("交易参数已变化，请重新确认");
  await assertRawWallet(rpc, tx);
  if (!isCurrent()) throw new Error("交易参数已变化，请重新确认");
  // No mandatory eth_call or estimateGas: without a custom gas limit,
  // the wallet supplies its own estimate.
  const hash = await rpc.send("eth_sendTransaction", [{
    ...rpcFields(tx),
    chainId: toQuantity(tx.chainId),
  }]);
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
    throw new Error("钱包返回无效的交易哈希，请先检查钱包交易记录");
  }
  return hash;
}

export type RawReceiptStatus = "pending" | "success" | "failed";

export async function readRawReceipt(
  rpc: RawRpc,
  chainId: number,
  hash: string,
): Promise<RawReceiptStatus> {
  const checkNetwork = async () => {
    const chain = await rpc.send("eth_chainId", []);
    if (typeof chain !== "string" || !/^0x[0-9a-f]+$/i.test(chain) || BigInt(chain) !== BigInt(chainId)) {
      throw new Error("交易所在网络已切换");
    }
  };
  await checkNetwork();
  const receipt = await rpc.send("eth_getTransactionReceipt", [hash]);
  await checkNetwork();
  if (receipt === null) return "pending";
  if (typeof receipt !== "object" || receipt === null ||
      !("transactionHash" in receipt) || typeof receipt.transactionHash !== "string" ||
      receipt.transactionHash.toLowerCase() !== hash.toLowerCase() ||
      !("status" in receipt)) throw new Error("RPC 返回无效的交易回执");
  if (receipt.status === "0x1") return "success";
  if (receipt.status === "0x0") return "failed";
  throw new Error("RPC 返回未知的交易状态");
}
