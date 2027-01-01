import {
  Contract,
  Interface,
  ZeroAddress,
  getAddress,
  parseUnits,
  type Provider,
} from "ethers";

export type Token = { symbol: string; decimals: number; address: string };
export const erc20 = new Interface([
  "function decimals() view returns(uint8)",
  "function symbol() view returns(string)",
  "function balanceOf(address) view returns(uint256)",
  "function allowance(address,address) view returns(uint256)",
  "function approve(address,uint256) returns(bool)",
]);
export const routerABI = new Interface([
  "function WETH() view returns(address)",
  "function getAmountsOut(uint256,address[]) view returns(uint256[])",
  "function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256) payable",
  "function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)",
  "function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)",
]);

export function address(value: string) {
  const a = getAddress(value.trim());
  if (a === ZeroAddress) throw Error("不能使用零地址");
  return a;
}

export function bps(value: string) {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(value))
    throw Error("百分比需小于 100，最多两位小数");
  return parseUnits(value, 2);
}
export function deduct(amount: bigint, fee: bigint) {
  if (fee < 0n || fee >= 10000n) throw Error("费率无效");
  const result = (amount * (10000n - fee)) / 10000n;
  if (result <= 0n) throw Error("数量太小，扣费后不足最小单位");
  return result;
}

export async function readToken(
  provider: Provider,
  input: string,
): Promise<Token> {
  const a = address(input);
  const token = new Contract(a, erc20, provider);
  const [symbol, decimals] = await Promise.all([
    token.symbol(),
    token.decimals(),
  ]);
  if (!symbol.trim() || decimals > 80n) throw Error("不支持该代币的名称或精度");
  return { address: a, symbol, decimals: Number(decimals) };
}

export async function getQuote(
  provider: Provider,
  router: string,
  from: Token,
  to: Token,
  amount: bigint,
  sell: bigint,
  buy: bigint,
) {
  const contract = new Contract(address(router), routerABI, provider);
  const wrapped: string = await contract.WETH();
  const start = from.address || wrapped,
    end = to.address || wrapped;
  if (start === end)
    throw Error("请选择不同的币种，暂不支持原生币与其包装币互换");
  const paths = [[start, end]];
  if (start !== wrapped && end !== wrapped) paths.push([start, wrapped, end]);
  // V2 报价只考虑池子收到的输入，输出币的转账税在最后一跳扣除。
  const net = deduct(amount, sell);
  const results = await Promise.allSettled(
    paths.map(async (path) => {
      const amounts: bigint[] = await contract.getAmountsOut(net, path);
      return { path, out: deduct(amounts[path.length - 1], buy) };
    }),
  );
  const quotes = results.flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );
  if (!quotes.length)
    throw Error(
      "无法报价，请检查流动性、数量和网络。已尝试直连及可用的包装币路径。",
    );
  const best = quotes.reduce((a, b) => (a.out >= b.out ? a : b));
  // 对比同一路径的小额报价，排除代币税和固定比例交易费。
  const sample = net / 1000n;
  let impact: number | undefined;
  if (sample > 0n) {
    const reference: bigint[] | undefined = await contract
      .getAmountsOut(sample, best.path)
      .catch(() => undefined);
    const smallOut = reference?.[best.path.length - 1];
    if (smallOut && smallOut >= 10000n) {
      const expected = smallOut * net * (10000n - buy);
      impact = Math.max(
        0,
        Number(10000n - (best.out * sample * 100000000n) / expected) / 100,
      );
    }
  }
  return { ...best, impact };
}

export function swapRequest(
  router: string,
  from: Token,
  to: Token,
  amount: bigint,
  path: string[],
  min: bigint,
  recipient: string,
  deadline: number,
) {
  if (amount <= 0n || min <= 0n) throw Error("支付和最低到账量必须大于零");
  const args = [min, path, address(recipient), deadline];
  const method = !from.address
    ? "swapExactETHForTokensSupportingFeeOnTransferTokens"
    : !to.address
      ? "swapExactTokensForETHSupportingFeeOnTransferTokens"
      : "swapExactTokensForTokensSupportingFeeOnTransferTokens";
  return {
    to: address(router),
    value: from.address ? 0n : amount,
    data: routerABI.encodeFunctionData(
      method,
      from.address ? [amount, ...args] : args,
    ),
  };
}
