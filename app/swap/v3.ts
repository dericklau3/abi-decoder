import { Contract, Interface, solidityPacked, type Provider } from "ethers";
import { defaultAbis } from "../components/default-abis";
import { address, type Token } from "./v2";

export const v3ABI = new Interface(
  defaultAbis.find((item) => item.name === "UniswapV3Router")!.abi,
);
const quoterABI = [
  "function WETH9() view returns(address)",
  "function factory() view returns(address)",
  "function quoteExactInput(bytes path,uint256 amountIn) returns(uint256 amountOut,uint160[],uint32[],uint256)",
];
// https://developers.uniswap.org/docs/protocols/v3/deployments
const ethereum = {
  router: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
  quoter: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
};
export const v3Networks: Partial<Record<number, typeof ethereum>> = {
  1: ethereum,
  10: ethereum,
  137: ethereum,
  42161: ethereum,
  11155111: {
    router: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
    quoter: "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3",
  },
  56: {
    router: "0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2",
    quoter: "0x78D78E420Da98ad378D7799bE8f4AF69033EB077",
  },
  8453: {
    router: "0x2626664c2603336E57B271c5C0b26F421741e481",
    quoter: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
  },
  43114: {
    router: "0xbb00FF08d01D300023C629E8fFfFcb65A5a578cE",
    quoter: "0xbe0F5544EC67e9B3b2D979aaA43f18Fd87E6257F",
  },
};
export const tiers = [100, 500, 3000, 10000];
export const feeLabel = (fee: number) => fee / 10000 + "%";
function pack(path: string[], fees: number[]) {
  if (!fees.length || fees.length !== path.length - 1)
    throw Error("V3 路径与费率不匹配");
  return solidityPacked(
    ["address", ...fees.flatMap(() => ["uint24", "address"])],
    [path[0], ...fees.flatMap((fee, i) => [fee, path[i + 1]])],
  );
}

export async function getV3Quote(
  provider: Provider,
  router: string,
  quoter: string,
  from: Token,
  to: Token,
  amount: bigint,
  fee: number,
) {
  const r = new Contract(address(router), v3ABI, provider),
    q = new Contract(address(quoter), quoterABI, provider);
  const [wrapped, factory, weth, source] = await Promise.all([
    r.WETH9(),
    r.factory(),
    q.WETH9(),
    q.factory(),
  ]).catch(() => {
    throw Error("请检查当前网络的 SwapRouter02 和 QuoterV2 地址");
  });
  if (wrapped !== weth || source !== factory)
    throw Error("Router 与 Quoter 的工厂或包装币不一致");
  const start = from.address || wrapped,
    end = to.address || wrapped;
  if (start === end)
    throw Error("请选择不同的币种，暂不支持原生币与其包装币互换");
  async function quote(
    path: string[],
    fees: number[],
    input: bigint,
  ): Promise<bigint> {
    const [out] = await q.quoteExactInput.staticCall(pack(path, fees), input);
    return out;
  }
  async function leg(a: string, b: string, input: bigint) {
    const path = [a, b];
    const results = await Promise.all(
      (fee ? [fee] : tiers).map(async (tier) => {
        const fees = [tier],
          out = await quote(path, fees, input).catch(() => 0n);
        return { path, fees, out };
      }),
    );
    return results.reduce((x, y) => (x.out >= y.out ? x : y));
  }
  // 路径只经过两个不同的池，第一跳输出越大，第二跳可获得的输出越大。
  async function viaWrapped() {
    if (start === wrapped || end === wrapped) return;
    const first = await leg(start, wrapped, amount);
    if (!first.out) return;
    const second = await leg(wrapped, end, first.out);
    return {
      path: [start, wrapped, end],
      fees: [...first.fees, ...second.fees],
      out: second.out,
    };
  }
  const [direct, via] = await Promise.all([
    leg(start, end, amount),
    viaWrapped(),
  ]);
  const best = via && via.out > direct.out ? via : direct;
  if (!best.out)
    throw Error("V3 无可用报价，请检查费率、流动性和 QuoterV2 地址");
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
