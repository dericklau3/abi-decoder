"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Contract, formatUnits, parseUnits, isAddress, isError } from "ethers";
import { useQuery } from "@tanstack/react-query";
import { useWallet } from "../components/wallet/WalletProvider";
import { COMMON_ERC20_TOKENS_BY_CHAIN } from "../components/contract-interaction-utils";
import ToolIcon from "../components/ToolIcon";
import {
  address,
  bps,
  deduct,
  erc20,
  getQuote,
  readToken,
  swapRequest,
  type Token,
} from "./v2";
import { feeLabel, getV3Quote, tiers, v3Networks, v3Request } from "./v3";
import "./swap.css";

const routers: Record<number, string> = {
  1: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
  11155111: "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3",
  56: "0x10ed43c718714eb63d5aa57b78b54704e256024e",
};
const short = (s: string) => s.slice(0, 6) + "…" + s.slice(-4);
function display(n: bigint, t: Token) {
  return formatUnits(n, t.decimals).replace(/\.0$/, "");
}
// 仅缩短卡片展示，预览和交易始终使用完整精度。
function compact(value: string) {
  const [whole, fraction = ""] = value.split(".");
  if (whole.length > 9 || (+value > 0 && +value < 0.000001))
    return Number(value).toExponential(4);
  const digits = Math.max(0, Math.min(6, 8 - whole.length));
  const tail = fraction.slice(0, digits).replace(/0+$/, "");
  return tail ? whole + "." + tail : whole;
}
function parseAmount(value: string, token: Token) {
  try {
    return /^\d*\.?\d*$/.test(value) ? parseUnits(value, token.decimals) : 0n;
  } catch {
    return 0n;
  }
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className="swap-modal"
      aria-label={title}
      ref={ref}
      onCancel={close}
    >
      <div className="sw-row">
        <h2>{title}</h2>
        <button aria-label="关闭" onClick={close}>
          <ToolIcon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function Coin({ token }: { token: Token }) {
  return (
    <>
      <span
        className="sw-avatar"
        data-coin={token.address ? "token" : token.symbol}
      >
        {!token.address && token.symbol === "ETH"
          ? "♦"
          : token.symbol.slice(0, 1)}
      </span>
      <bdi>{token.symbol}</bdi>
    </>
  );
}
const defaults = {
  protocol: "V2",
  custom: "",
  customV3: "",
  quoter: "",
  fee: "0",
  slip: "0.5",
  minutes: "20",
  recipient: "",
  sell: "0",
  buy: "0",
};
type Settings = typeof defaults;
function Options({
  value,
  save,
  preset,
  chain,
  from,
  to,
}: {
  value: Settings;
  save: (s: Settings) => void;
  preset: string;
  chain: number;
  from: Token;
  to?: Token;
}) {
  const [draft, set] = useState(value);
  const v3 = draft.protocol === "V3";
  const network = v3Networks[chain];
  const [error, fail] = useState("");
  function field(key: keyof Settings, label: string, hint = "") {
    return (
      <label>
        {label}
        <input
          placeholder={hint}
          value={draft[key]}
          onChange={(e) => set({ ...draft, [key]: e.target.value.trim() })}
        />
      </label>
    );
  }
  function submit() {
    try {
      if (v3) {
        if (!network && (!draft.customV3 || !draft.quoter))
          throw Error("当前网络请填写 SwapRouter02 和 QuoterV2 地址");
        address(draft.customV3 || network!.router);
        address(draft.quoter || network!.quoter);
      } else if (draft.custom || !preset) address(draft.custom);
      if (draft.recipient) address(draft.recipient);
      if (
        !/^\d+$/.test(draft.minutes) ||
        +draft.minutes < 1 ||
        +draft.minutes > 1440
      )
        throw Error("有效期为 1 到 1440 分钟");
      bps(draft.slip);
      if (!v3) [draft.sell, draft.buy].forEach(bps);
      save(draft);
    } catch (e) {
      fail(
        e instanceof Error && !isError(e, "INVALID_ARGUMENT")
          ? e.message
          : "请检查 Router、Quoter 和收款地址",
      );
    }
  }
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="sw-protocol">
          {["V2", "V3"].map((protocol) => (
            <button
              type="button"
              key={protocol}
              aria-pressed={draft.protocol === protocol}
              onClick={() => {
                set({ ...draft, protocol });
                fail("");
              }}
            >
              {protocol === "V3" ? "Uniswap V3" : "V2 Router"}
            </button>
          ))}
        </div>
        {v3 ? (
          <>
            <label>
              流动池费率
              <select
                value={draft.fee}
                onChange={(e) => set({ ...draft, fee: e.target.value })}
              >
                <option value="0">自动选择（比较各费率）</option>
                {tiers.map((f) => (
                  <option key={f} value={f}>
                    {feeLabel(f)}
                  </option>
                ))}
              </select>
            </label>
            {field(
              "customV3",
              "SwapRouter02",
              network?.router || "请输入 Router 地址",
            )}
            {field(
              "quoter",
              "QuoterV2",
              network?.quoter || "请输入报价合约地址",
            )}
            <p>
              自动比较直连和包装币中转路径。手动选择费率时，每一跳都使用该费率。
            </p>
            <p className="sw-warn">V3 不支持转账扣税或燃烧币，请使用 V2。</p>
          </>
        ) : (
          field(
            "custom",
            "自定义 V2 Router",
            preset ? "留空使用 " + preset : "请输入 Router 地址",
          )
        )}
        {(v3 ? draft.customV3 : draft.custom) && (
          <p className="sw-warn">
            请核实合约地址。授权后该 Router 将能转走授权额度内的代币。
          </p>
        )}
        <div className="sw-row">
          {field("slip", "滑点容忍度 (%)")}
          {field("minutes", "有效期（分钟）")}
        </div>
        {field("recipient", "收款地址", "默认当前钱包")}
        {!v3 && (
          <>
            <h3>燃烧 / 转账税</h3>
            <p>
              默认使用兼容扣税的兑换方法。已知税率时填入，普通代币填
              0。税率不会自动识别，实际扣税超过预期可能导致交易失败。
            </p>
            <div className="sw-row">
              {from.address && field("sell", "卖出税 (%)")}
              {to?.address && field("buy", "买入税 (%)")}
            </div>
          </>
        )}
        {error && <p className="sw-warn">{error}</p>}
        <button className="sw-primary">完成</button>
      </form>
    </>
  );
}

export default function Swap() {
  const { chainId, account } = useWallet();
  return <Exchange key={String(chainId) + account} />;
}
function Exchange() {
  const { provider, chainId, account, nativeCurrencySymbol, openWalletModal } =
    useWallet();
  const chain = chainId ?? 1;
  const v2Preset = routers[chain]
    ? chain === 56
      ? "PancakeSwap V2"
      : "Uniswap V2"
    : "";
  const native = {
    address: "",
    symbol: chainId ? nativeCurrencySymbol : "ETH",
    decimals: 18,
  };
  const common: Token[] =
    chain === 1
      ? [
          {
            address: address("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"),
            symbol: "USDC",
            decimals: 6,
          },
        ]
      : (COMMON_ERC20_TOKENS_BY_CHAIN[chain] ?? []);
  const [tokens, setTokens] = useState<Token[]>([native, ...common]);
  const [from, setFrom] = useState<Token>(native);
  const [to, setTo] = useState<Token | undefined>(common[0]);
  const [input, change] = useState("");
  const [settings, setSettings] = useState({
    ...defaults,
    protocol: !v2Preset && v3Networks[chain] ? "V3" : "V2",
  });
  const v3 = settings.protocol === "V3";
  const [modal, show] = useState<"from" | "to" | "options" | "preview" | null>(
    null,
  );
  const [search, searchFor] = useState("");
  const [busy, lock] = useState(false);
  const [message, notify] = useState("");
  const [hash, setHash] = useState("");
  const network = v3Networks[chain];
  const router = v3
    ? settings.customV3 || network?.router || ""
    : settings.custom || routers[chain];
  const quoter = settings.quoter || network?.quoter || "";
  const routerName = v3
    ? settings.customV3
      ? "自定义 V3"
      : "Uniswap V3"
    : settings.custom
      ? "自定义 V2"
      : v2Preset || "设置 Router";
  const recipient = settings.recipient || account;
  const amount = parseAmount(input, from);
  const [settled, settle] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => settle(input), 350);
    return () => clearTimeout(timer);
  }, [input]);
  const base = ["swap", chain, account];
  const query = {
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: busy || modal === "preview" ? (false as const) : 20000,
  };
  const tokenQuery = useQuery({
    queryKey: [...base, "token", search],
    enabled: !!provider && isAddress(search) && !!modal,
    retry: false,
    queryFn: () => readToken(provider!, search),
  });
  const filtered = tokens.filter(
    (t) =>
      t.symbol.toLowerCase().includes(search.toLowerCase()) ||
      t.address.toLowerCase() === search.toLowerCase(),
  );
  if (
    tokenQuery.data &&
    !tokens.some((t) => t.address === tokenQuery.data.address)
  )
    filtered.push(tokenQuery.data);
  const funds = useQuery({
    ...query,
    queryKey: [...base, "funds", from.address, to?.address, router],
    enabled: !!provider && !!account,
    queryFn: async () => {
      const balance = async (t: Token): Promise<bigint> =>
        t.address
          ? new Contract(t.address, erc20, provider).balanceOf(account)
          : provider!.getBalance(account);
      const [pay, receive, allowance] = await Promise.all([
        balance(from),
        to ? balance(to) : undefined,
        from.address && router
          ? new Contract(from.address, erc20, provider).allowance(
              account,
              router,
            )
          : 0n,
      ]);
      return { pay, receive, allowance: allowance as bigint };
    },
  });
  const quote = useQuery({
    ...query,
    queryKey: [
      ...base,
      "quote",
      settings.protocol,
      quoter,
      settings.fee,
      router,
      from.address,
      to?.address,
      input,
      settings.sell,
      settings.buy,
      settings.slip,
    ],
    enabled: !!provider && !!router && !!to && amount > 0n && input === settled,
    queryFn: async () => {
      const q = v3
        ? await getV3Quote(
            provider!,
            router,
            quoter,
            from,
            to!,
            amount,
            Number(settings.fee),
          )
        : {
            fees: [] as number[],
            ...(await getQuote(
              provider!,
              router,
              from,
              to!,
              amount,
              bps(settings.sell),
              bps(settings.buy),
            )),
          };
      return { ...q, min: deduct(q.out, bps(settings.slip)) };
    },
  });
  const q = quote.isError || input !== settled ? undefined : quote.data;
  const balance = funds.data?.pay;
  const approve = !!from.address && (funds.data?.allowance ?? 0n) < amount;
  const reset = approve && !!funds.data?.allowance;
  const action = reset
    ? "清零旧授权"
    : approve
      ? "授权 " + from.symbol
      : "确认兑换";
  async function prepareRequest() {
    if (!provider || !q || !to) throw Error("请重新获取报价");
    const block = await provider.getBlock("latest");
    if (!block) throw Error("无法读取区块时间");
    return approve
      ? {
          to: from.address,
          data: erc20.encodeFunctionData("approve", [
            router,
            reset ? 0n : amount,
          ]),
        }
      : v3
        ? v3Request(
            router,
            from,
            to,
            amount,
            q.path,
            q.fees,
            q.min,
            recipient,
            block.timestamp + Number(settings.minutes) * 60,
          )
        : swapRequest(
            router,
            from,
            to,
            amount,
            q.path,
            q.min,
            recipient,
            block.timestamp + Number(settings.minutes) * 60,
          );
  }
  const gas = useQuery({
    queryKey: [
      ...base,
      "gas",
      router,
      from.address,
      to?.address,
      input,
      recipient,
      q?.min.toString(),
      q?.path,
      q?.fees,
      approve,
      reset,
      settings.minutes,
    ],
    enabled: !!provider && !!q && !!to && modal === "preview" && !busy,
    retry: false,
    queryFn: async () => {
      const request = await prepareRequest();
      const [units, fees] = await Promise.all([
        provider!.estimateGas({ ...request, from: account }),
        provider!.getFeeData(),
      ]);
      return fees.gasPrice === null
        ? null
        : display(units * fees.gasPrice, native);
    },
  });
  const problem = !to
    ? "请选择代币"
    : amount <= 0n
      ? input
        ? "请输入有效数量"
        : "请输入数量"
      : funds.isError
        ? "余额或授权读取失败"
        : balance === undefined
          ? "读取余额中…"
          : amount > balance || (!from.address && amount === balance)
            ? "余额不足，请预留 Gas"
            : !q
              ? quote.isError
                ? "报价失败"
                : "报价中…"
              : "";
  function select(side: "from" | "to", token: Token) {
    if (!tokens.some((t) => t.address === token.address))
      setTokens([...tokens, token]);
    if (side === "from") {
      if (token.address === to?.address) setTo(from);
      setFrom(token);
    } else {
      if (token.address === from.address) {
        if (!to) return;
        setFrom(to);
      }
      setTo(token);
    }
    setSettings({ ...settings, sell: "0", buy: "0" });
    change("");
    show(null);
    notify("");
    setHash("");
  }
  async function submit() {
    if (!q || !provider || !to || busy || problem) return;
    lock(true);
    show(null);
    notify("正在模拟交易…");
    setHash("");
    let sent = false;
    try {
      const signer = await provider.getSigner(account);
      const request = await prepareRequest();
      const result = await signer.call(request);
      if (
        approve &&
        result !== "0x" &&
        !erc20.decodeFunctionResult("approve", result)[0]
      )
        throw Error("授权失败");
      if (
        Number(await provider.send("eth_chainId", [])) !== chain ||
        String((await provider.send("eth_accounts", []))[0]).toLowerCase() !==
          account.toLowerCase()
      )
        throw Error("钱包已切换");
      notify("请在钱包中确认");
      const tx = await signer.sendTransaction({ ...request, chainId: chain });
      sent = true;
      setHash(tx.hash);
      notify("等待链上确认…");
      const receipt = await tx.wait();
      if (!receipt?.status) throw Error("交易失败");
      if (!approve) change("");
      notify(
        reset
          ? "已清零，请继续授权"
          : approve
            ? "授权已确认，请核对报价后兑换"
            : "兑换已确认",
      );
      await Promise.all([funds.refetch(), approve ? quote.refetch() : null]);
    } catch (e) {
      notify(
        isError(e, "ACTION_REJECTED")
          ? "已取消签名"
          : sent
            ? "请通过交易哈希核实链上状态"
            : (approve
                ? "授权未提交"
                : v3
                  ? "兑换未提交，请核对费率、滑点、余额及 SwapRouter02 地址"
                  : "兑换未提交，请核对税率、滑点、余额及 Router 兼容性") +
              " · " +
              (isError(e, "CALL_EXCEPTION")
                ? e.reason || e.shortMessage
                : e instanceof Error
                  ? e.message
                  : "请求失败"
              ).slice(0, 180),
      );
    } finally {
      lock(false);
    }
  }
  function panel(side: "from" | "to", token?: Token, bal?: bigint) {
    const pay = side === "from";
    return (
      <section>
        <div className="sw-row">
          <small>{pay ? "支付" : "预计收到"}</small>
          {pay && (
            <div className="sw-pair">
              {[25, 50, 100].map((p) => (
                <button
                  className="sw-percent"
                  key={p}
                  disabled={!bal}
                  title={
                    !from.address && p === 100
                      ? "预留 1% 支付网络费"
                      : undefined
                  }
                  onClick={() =>
                    change(
                      display(
                        (bal! * BigInt(!from.address && p === 100 ? 99 : p)) /
                          100n,
                        from,
                      ),
                    )
                  }
                >
                  {p === 100 ? "最大" : p + "%"}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="sw-row sw-mid">
          <input
            aria-label={pay ? "支付数量" : "预计收到数量"}
            inputMode="decimal"
            placeholder="0"
            readOnly={!pay}
            title={pay ? input : q && token ? display(q.out, token) : ""}
            value={
              pay ? input : q && token ? compact(display(q.out, token)) : ""
            }
            onChange={(e) => change(e.target.value.trim())}
          />
          <button
            className="sw-coin"
            onClick={() => {
              searchFor("");
              show(side);
            }}
          >
            {token ? <Coin token={token} /> : "选择代币"}
            <span>⌄</span>
          </button>
        </div>
        <div className="sw-row">
          <small title={token?.address}>
            {token?.address ? short(token.address) : token ? "原生币" : ""}
          </small>
          <small title={token && bal !== undefined ? display(bal, token) : ""}>
            余额{" "}
            {token && bal !== undefined ? compact(display(bal, token)) : "—"}
          </small>
        </div>
      </section>
    );
  }
  const details =
    q && to ? (
      <div className="sw-details">
        <div className="sw-row">
          <small>最少收到</small>
          <bdi>
            {modal === "preview"
              ? display(q.min, to)
              : compact(display(q.min, to))}{" "}
            {to.symbol}
          </bdi>
        </div>
        <div className="sw-row">
          <small>价格影响（估算）</small>
          <span className={(q.impact ?? 0) >= 5 ? "sw-warn" : ""}>
            {q.impact === undefined ? "—" : q.impact + "%"}
          </span>
        </div>
        <div className="sw-row">
          <small>兑换路径</small>
          <bdi>
            {from.symbol} →{" "}
            {q.path.length === 3 ? "W" + native.symbol + " → " : ""}
            {to.symbol}
          </bdi>
        </div>
      </div>
    ) : null;
  const options = () => show("options");
  const close = () => show(null);
  return (
    <div className="sw-wrap">
      <article className="sw-card">
        <fieldset disabled={busy}>
          <div className="sw-row sw-head">
            <h1>兑换</h1>
            <div className="sw-pair">
              <button className="cb-button" onClick={options}>
                {routerName} ⌄
              </button>
              <button
                className="cb-button"
                aria-label="兑换设置"
                onClick={options}
              >
                <ToolIcon name="settings" />
              </button>
            </div>
          </div>
          <div className="sw-boxes">
            {panel("from", from, balance)}
            {panel("to", to, funds.data?.receive)}
            <button
              className="sw-flip"
              disabled={!to}
              aria-label="反转兑换方向"
              onClick={() => to && select("from", to)}
            >
              <ToolIcon name="arrow" size={22} />
            </button>
          </div>
          {q && to && amount > 0n && (
            <div className="sw-row sw-rate">
              <bdi>
                1 {from.symbol} ≈{" "}
                {compact(
                  formatUnits(
                    (q.out * 10n ** BigInt(from.decimals + 18)) /
                      (amount * 10n ** BigInt(to.decimals)),
                    18,
                  ),
                )}{" "}
                {to.symbol}
              </bdi>
              <button aria-label="刷新报价" onClick={() => quote.refetch()}>
                <ToolIcon name="exchange" />
              </button>
            </div>
          )}
          {details}
          {v3 ? (
            <>
              <div className="sw-row sw-line">
                <small>流动池费率</small>
                <button onClick={options}>
                  {settings.fee === "0" ? "自动 " : ""}
                  {q
                    ? q.fees.map(feeLabel).join(" → ")
                    : settings.fee === "0"
                      ? ""
                      : feeLabel(Number(settings.fee))}{" "}
                  ✎
                </button>
              </div>
              <p>转账扣税或燃烧币请使用 V2。</p>
            </>
          ) : (
            <div className="sw-row sw-line">
              <small>卖出税 / 买入税</small>
              <button onClick={options}>
                {settings.sell}% / {settings.buy}%
              </button>
            </div>
          )}
          <div className="sw-row sw-line">
            <small>滑点容忍度</small>
            <button onClick={options}>{settings.slip}% ✎</button>
          </div>
          {+settings.slip >= 5 && (
            <p className="sw-warn">滑点较高，请核对最低到账量。</p>
          )}
          {quote.isError && amount > 0n && (
            <p className="sw-warn">{quote.error.message.slice(0, 120)}</p>
          )}
          <button
            className="sw-primary"
            disabled={
              !!account &&
              !!router &&
              (!!problem || quote.isFetching || funds.isFetching)
            }
            onClick={() =>
              !account
                ? openWalletModal()
                : !router
                  ? options()
                  : show("preview")
            }
          >
            {busy
              ? "处理中…"
              : !account
                ? "连接钱包"
                : !router
                  ? "设置 Router"
                  : problem || (approve ? "预览授权" : "预览兑换")}
          </button>
        </fieldset>
        <div role="status">
          {message && <p>{message}</p>}
          {hash && <code>{hash}</code>}
        </div>
      </article>
      {(modal === "to" || modal === "from") && (
        <Modal title="选择代币" close={close}>
          <input
            autoFocus
            placeholder="搜索名称或粘贴代币合约地址"
            value={search}
            onChange={(e) => searchFor(e.target.value.trim())}
          />
          {filtered.map((t) => (
            <button
              className="sw-option"
              key={t.address}
              disabled={!to && modal === "to" && t.address === from.address}
              onClick={() => select(modal, t)}
            >
              <Coin token={t} />
              <small>{t.address || "原生币"}</small>
            </button>
          ))}
          {!filtered.length && (
            <p>
              {!provider
                ? "请先连接钱包以查询代币"
                : tokenQuery.isFetching
                  ? "读取中…"
                  : tokenQuery.isError
                    ? "无法读取代币，请核对网络与地址"
                    : "未找到，请粘贴完整代币地址"}
            </p>
          )}
        </Modal>
      )}
      {modal === "options" && (
        <Modal title="兑换设置" close={close}>
          <Options
            value={settings}
            save={(s) => {
              setSettings(s);
              close();
            }}
            preset={v2Preset}
            chain={chain}
            from={from}
            to={to}
          />
        </Modal>
      )}
      {modal === "preview" && (
        <Modal title={action} close={close}>
          <p>网络 ID · {chain}</p>
          <p>
            预估网络费 ·{" "}
            {gas.data
              ? gas.data + " " + native.symbol
              : gas.isFetching
                ? "估算中…"
                : "暂不可用"}
          </p>
          <p>Router · {router}</p>
          <p>
            {approve ? "授权" : "支付"} {reset ? "0" : display(amount, from)}{" "}
            {from.symbol}
            <br />
            {from.address}
          </p>
          {approve ? (
            <p>只授权当前 Router。确认后仍需单独提交兑换。</p>
          ) : (
            <>
              <p>
                预计收到 {q && to && display(q.out, to)} {to?.symbol}
                <br />
                {to?.address}
              </p>
              {details}
              <p>收款地址 · {recipient}</p>
              <p>
                有效期 {settings.minutes} 分钟 · 滑点 {settings.slip}%
              </p>
              {v3 ? (
                <p>V3 流动池费率 · {q?.fees.map(feeLabel).join(" → ")}</p>
              ) : (
                <p>
                  已按卖出税 {settings.sell}%、买入税 {settings.buy}%
                  估算。燃烧币请核实税率。
                </p>
              )}
            </>
          )}
          <button
            className="sw-primary"
            disabled={busy || !!problem || !q}
            onClick={submit}
          >
            {action}
          </button>
        </Modal>
      )}
    </div>
  );
}
