import { Contract, Interface, solidityPacked, type Provider } from "ethers";
import { defaultAbis } from "../components/default-abis";
import { address, type Token } from "./v2";

export const v3ABI = new Interface(
  defaultAbis.find((item) => item.name === "UniswapV3Router")!.abi,
);
// https://developers.uniswap.org/docs/protocols/v3/deployments
const ethereum = {
  router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
};
export const v3Networks: Partial<Record<number, typeof ethereum>> = {
  1: ethereum,
  10: ethereum,
  137: ethereum,
  42161: ethereum,
  11155111: {
    router: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
  },
  56: {
    router: "0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2",
  },
  97: {
    router: "0x9a489505a00cE272eAa5e07Dba6491314CaE3796",
  },
  8453: {
    router: "0x2626664c2603336E57B271c5C0b26F421741e481",
  },
  43114: {
    router: "0xbb00FF08d01D300023C629E8fFfFcb65A5a578cE",
  },
};
export const tiers = [100, 500, 2500, 3000, 10000];

// V3 以百万分之一为单位，百分数的四位小数对应整数费率。
export function parseFeePercent(input: string) {
  const value = input.trim();
  if (!/^(?:\d{1,2}(?:\.\d{1,4})?|\.\d{1,4})$/.test(value))
    throw Error("费率需大于 0 且小于 100，最多四位小数");
  const [whole, fraction = ""] = value.split(".");
  const fee = Number(whole) * 10000 + Number(fraction.padEnd(4, "0"));
  if (!fee) throw Error("费率必须大于 0");
  return fee;
}
export const feeLabel = (fee: number) => fee / 10000 + "%";
function pack(path: string[], fees: number[]) {
  if (!fees.length || fees.length !== path.length - 1)
    throw Error("V3 路径与费率不匹配");
  return solidityPacked(
    ["address", ...fees.flatMap(() => ["uint24", "address"])],
    [path[0], ...fees.flatMap((fee, i) => [fee, path[i + 1]])],
  );
}

export async function readWrapped(
  provider: Provider,
  router: string,
): Promise<string> {
  const contract = new Contract(address(router), v3ABI, provider);
  return address(await contract.WETH9());
}

export async function getV3Quote(
  provider: Provider,
  router: string,
  account: string,
  wrapped: string,
  from: Token,
  to: Token,
  amount: bigint,
  fee: number,
) {
  const start = from.address || wrapped,
    end = to.address || wrapped;
  if (start === end)
    throw Error("请选择不同的币种，暂不支持原生币与其包装币互换");
  async function quote(
    path: string[],
    fees: number[],
    input: bigint,
  ): Promise<bigint> {
    // 只在 eth_call 中放宽最低到账量和期限。正式交易使用用户确认的下限和期限。
    const output =
      path.at(-1) === end
        ? to
        : { address: wrapped, decimals: 18, symbol: "WETH" };
    const request = v3Request(
      router,
      from,
      output,
      input,
      path,
      fees,
      1n,
      account,
      Number.MAX_SAFE_INTEGER,
    );
    const data = await provider.call({ ...request, from: account });
    const [results] = v3ABI.decodeFunctionResult(
      "multicall(uint256,bytes[])",
      data,
    );
    const method = fees.length === 1 ? "exactInputSingle" : "exactInput";
    return v3ABI.decodeFunctionResult(method, results[0])[0];
  }
  async function bestRoute(path: string[], prefix: number[] = []) {
    const results = await Promise.all(
      (fee ? [fee] : tiers).map(async (tier) => {
        const fees = [...prefix, tier];
        const out = await quote(path, fees, amount).catch(() => 0n);
        return { path, fees, out };
      }),
    );
    return results.reduce((x, y) => (x.out >= y.out ? x : y));
  }
  async function viaWrapped() {
    if (start === wrapped || end === wrapped) return;
    const first = await bestRoute([start, wrapped]);
    if (!first.out) return;
    // 每次模拟独立执行，第二跳必须连同第一跳一起模拟，不能假设钱包持有包装币。
    return bestRoute([start, wrapped, end], first.fees);
  }
  const [direct, via] = await Promise.all([
    bestRoute([start, end]),
    viaWrapped(),
  ]);
  const best = via && via.out > direct.out ? via : direct;
  if (!best.out)
    throw Error("V3 模拟失败，请检查 Router、流动性、费率、余额和授权");
  const sample = amount / 1000n;
  const small = sample
    ? await quote(best.path, best.fees, sample).catch(() => 0n)
    : 0n;
  const impact =
    small >= 10000n
      ? Math.max(
          0,
          Number(10000n - (best.out * sample * 10000n) / (small * amount)) /
            100,
        )
      : undefined;
  return { ...best, impact };
}

export function v3Request(
  router: string,
  from: Token,
  to: Token,
  amount: bigint,
  path: string[],
  fees: number[],
  min: bigint,
  recipient: string,
  deadline: number,
) {
  if (amount <= 0n || min <= 0n) throw Error("支付和最低到账量必须大于零");
  const packed = pack(path, fees);
  const target = address(router),
    receiver = address(recipient);
  // 原生币输出先由 Router 接收 WETH9，再在同一笔交易内解包。
  const dest = to.address ? receiver : target;
  const calls = [
    fees.length === 1
      ? v3ABI.encodeFunctionData("exactInputSingle", [
          [path[0], path[1], fees[0], dest, amount, min, 0n],
        ])
      : v3ABI.encodeFunctionData("exactInput", [[packed, dest, amount, min]]),
  ];
  if (!to.address)
    calls.push(
      v3ABI.encodeFunctionData("unwrapWETH9(uint256,address)", [min, receiver]),
    );
  if (!from.address) calls.push(v3ABI.encodeFunctionData("refundETH"));
  return {
    to: target,
    value: from.address ? 0n : amount,
    data: v3ABI.encodeFunctionData("multicall(uint256,bytes[])", [
      deadline,
      calls,
    ]),
  };
}
