"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Contract, formatUnits, parseUnits, isError } from "ethers";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useWallet } from "../components/wallet/WalletProvider";
import { COMMON_ERC20_TOKENS_BY_CHAIN } from "../components/contract-interaction-utils";
import { TransactionStatus, useTransactionChecks } from "../components/TransactionStatus";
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
import {
  feeLabel,
  parseFeePercent,
  getV3Quote,
  readWrapped,
  tiers,
  v3Request,
} from "./v3";
import "./swap.css";
import { RouterSettings, presets } from "./RouterSettings";
import { valid, loadChoice, savedTokens, selectedPreset } from "./preferences";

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
  fee: "0",
  slip: "0.5",
  minutes: "20",
};
type Settings = typeof defaults;
function Options({
  value,
  save,
  v3,
}: {
  value: Settings;
  save: (s: Settings) => void;
  v3: boolean;
}) {
  const isCustom = value.fee !== "0" && !tiers.includes(Number(value.fee));
  const [customFee, setCustomFee] = useState(
    isCustom ? String(Number(value.fee) / 10000) : "",
  );
  const [draft, set] = useState({
    ...value,
    fee: isCustom ? "custom" : value.fee,
  });
  const [error, fail] = useState("");
  function field(key: keyof Settings, label: string) {
    return (
      <label>
        {label}
        <input
          value={draft[key]}
          onChange={(e) => set({ ...draft, [key]: e.target.value.trim() })}
        />
      </label>
    );
  }
  function submit() {
    try {
      if (
        !/^\d+$/.test(draft.minutes) ||
        +draft.minutes < 1 ||
        +draft.minutes > 1440
      )
        throw Error("有效期为 1 到 1440 分钟");
      bps(draft.slip);
      save({
        ...draft,
        fee:
          draft.fee === "custom"
            ? String(parseFeePercent(customFee))
            : draft.fee,
      });
    } catch (e) {
      fail(e instanceof Error ? e.message : "请检查兑换设置");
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
        {v3 && (
          <label>
            流动池费率
            <select
              value={draft.fee}
              onChange={(e) => {
                fail("");
                set({ ...draft, fee: e.target.value });
              }}
            >
              <option value="0">自动选择（比较各费率）</option>
              {tiers.map((f) => (
                <option key={f} value={f}>
                  {feeLabel(f)}
                </option>
              ))}
              <option value="custom">自定义</option>
            </select>
          </label>
        )}
        {v3 && draft.fee === "custom" && (
          <label>
            自定义费率 (%)
            <input
              inputMode="decimal"
              placeholder="例如 0.15，最多四位小数"
              value={customFee}
              onChange={(e) => {
                fail("");
                setCustomFee(e.target.value);
              }}
            />
          </label>
        )}
        <div className="sw-row">
          {field("slip", "滑点容忍度 (%)")}
          {field("minutes", "有效期（分钟）")}
        </div>
        {error && <p className="sw-warn">{error}</p>}
        <button className="sw-primary">完成</button>
      </form>
    </>
  );
}
function TokenRow({ token, current, other, disabled, add, choose }: {
  token: Token;
  current?: Token;
  other?: Token;
  disabled: boolean;
  add: boolean;
  choose: () => void;
}) {
  const { provider, account, chainId } = useWallet();
  const balance = useQuery({
    queryKey: ["swap", chainId, account, "balance", token.address],
    enabled: !!provider && !!account,
    retry: false,
    refetchInterval: 20000,
    queryFn: async (): Promise<bigint> => token.address
      ? new Contract(token.address, erc20, provider!).balanceOf(account)
      : provider!.getBalance(account),
  });
  const amount = balance.isError ? "读取失败" :
    balance.data !== undefined ? display(balance.data, token) : provider ? "读取中…" : "—";
  const active = current?.address.toLowerCase() === token.address.toLowerCase();
  const swap = other?.address.toLowerCase() === token.address.toLowerCase();
  const row = (
    <>
      <span className="sw-pair">
        <Coin token={token} />
        {active ? <em>✓ 当前</em> : swap && !disabled ? <em>对调</em> : null}
      </span>
      <span title={amount}>{add || balance.data === undefined || balance.isError
        ? amount : compact(amount)}</span>
      <small title={token.address}>{!token.address ? "原生币" : add ? token.address : short(token.address)}</small>
    </>
  );
  return add ? (
    <div className="sw-import">
      <div className="sw-token">{row}</div>
      <p className="sw-warn">请核对合约地址，同名代币可能来自不同合约。</p>
      <button className="sw-primary" onClick={choose}>添加并选择</button>
    </div>
  ) : (
    <button className="sw-token" disabled={disabled} onClick={choose} aria-pressed={active}>
      {row}
    </button>
  );
}

function TokenPicker({ selectWallet, builtins, side, from, to, select }: {
  selectWallet: () => void;
  builtins: Token[];
  side: "from" | "to";
  from: Token;
  to?: Token;
  select: (token: Token, warning: string) => void;
}) {
  const { chainId, account, provider, networkName } = useWallet();
  const key = chainId === null ? "" : "abi-decoder:tokens:" + chainId;
  const [stored] = useState(() => savedTokens(key));
  const [search, searchFor] = useState("");
  const term = search.toLowerCase();
  const exact = valid(search);
  const invalid = /^0x.{40}$/i.test(search) && !exact;
  const known = new Set(builtins.map(t => t.address.toLowerCase()));
  const add = exact && !known.has(term) && !stored.includes(term);
  const addresses = exact ? [term] : stored.filter(a => !known.has(a));
  const metadata = useQueries({
    queries: addresses.map(a => ({
      queryKey: ["swap", chainId, "token", a],
      enabled: !!provider,
      queryFn: (): Promise<Token> => readToken(provider!, a),
      retry: false,
      staleTime: 60000,
    })),
  });
  const loaded: Token[] = metadata.flatMap(result => result.data ? [result.data] : []);
  const filtered = invalid ? [] : [...loaded, ...(exact ? [] : builtins)].filter(t =>
    t.symbol.toLowerCase().includes(term) || t.address.toLowerCase().includes(term),
  );
  const failed = metadata.some(result => result.isError);
  const loading = metadata.some(result => result.isFetching);
  function choose(token: Token) {
    let warning = "";
    if (add && key) {
      try {
        const list = savedTokens(key).filter(a => a !== term);
        localStorage.setItem(key, JSON.stringify([term, ...list]));
      } catch {
        warning = "已选择代币，但浏览器未能保存地址。";
      }
    }
    select(token, warning);
  }
  return (
    <>
      <p>{networkName || "请先连接钱包"}</p>
      <input type="search" autoFocus autoComplete="off" spellCheck={false}
        placeholder="搜索代币符号或粘贴合约地址"
        value={search} onChange={e => searchFor(e.target.value.trim())} />
      {!account && <button className="sw-percent" onClick={selectWallet}>连接钱包</button>}
      <div className="sw-row sw-caption"><small>代币</small><small>余额</small></div>
      {filtered.map(t => (
        <TokenRow key={t.address} token={t} add={add}
          current={side === "from" ? from : to} other={side === "from" ? to : from}
          disabled={!to && side === "to" && t.address.toLowerCase() === from.address.toLowerCase()}
          choose={() => choose(t)} />
      ))}
      {invalid ? <p>请检查代币合约地址及大小写校验。</p> :
        exact && !provider ? <p>请连接当前网络的钱包以查询代币。</p> :
        loading ? <p>正在读取代币信息…</p> :
        failed ? <p>部分代币读取失败，请核对网络与地址。{" "}
          <button className="sw-percent" onClick={() => metadata.forEach(r => {
            if (r.isError) void r.refetch();
          })}>重试</button></p> :
        !filtered.length && <p>{/^0x[0-9a-f]{0,39}$/.test(term)
          ? "请补全合约地址（" + (term.length - 2) + "/40）"
          : "未找到代币，请检查地址及大小写校验"}</p>}
    </>
  );
}

export default function Swap() {
  const { chainId, networkName, account } = useWallet();
  const routerPrefix =
    chainId === null ? "" : `abi-decoder:swap:${networkName}:${chainId}:router:`;
  return <Exchange key={routerPrefix + account} routerPrefix={routerPrefix} />;
}
function Exchange({ routerPrefix }: { routerPrefix: string }) {
  const {
    provider,
    chainId,
    networkName,
    account,
    nativeCurrencySymbol,
    openWalletModal,
  } = useWallet();
  const chain = chainId ?? 1;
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
  const [temporary, remember] = useState<Token[]>([]);
  const [from, setFrom] = useState<Token>(native);
  const [to, setTo] = useState<Token | undefined>(common[0]);
  const [input, change] = useState("");
  const [settings, setSettings] = useState(defaults);
  const [protocol, setProtocol] = useState(
    !presets(chain, "V2").length && presets(chain, "V3").length ? "V3" : "V2",
  );
  const v3 = protocol === "V3";
  const [choices, setChoices] = useState(() => ({
    V2: loadChoice(routerPrefix && routerPrefix + "V2"),
    V3: loadChoice(routerPrefix && routerPrefix + "V3"),
  }));
  const [modal, show] = useState<"from" | "to" | "options" | "preview" | "router" | null>(null);
  const { checks, track, clear } = useTransactionChecks();
  const check = checks.swap;
  const [sending, lock] = useState(false);
  const busy = sending || check?.kind === "waiting";
  const [message, notify] = useState("");
  const routerKey = v3 ? "V3" : "V2";
  const list = presets(chain, routerKey);
  const choice = choices[routerKey];
  const preset = selectedPreset(list, choice);
  const router = choice.custom ? choice.address : preset?.address ?? "";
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
  const balance = funds.data?.pay;
  const approve =
    !!from.address && funds.data !== undefined && funds.data.allowance < amount;
  const wrapped = useQuery({
    queryKey: [...base, "wrapped", router],
    enabled: v3 && !!provider && !!router,
    queryFn: () => readWrapped(provider!, router),
    retry: false,
    staleTime: 60000,
  });
  const sameAsset =
    v3 &&
    !!to &&
    !!wrapped.data &&
    (from.address || wrapped.data).toLowerCase() === (to.address || wrapped.data).toLowerCase();
  const canSimulate =
    !v3 ||
    (!!wrapped.data &&
      !wrapped.isError &&
      !sameAsset &&
      !approve &&
      balance !== undefined &&
      balance >= amount &&
      !funds.isError);
  const needsApproval = v3 && approve;
  const quote = useQuery({
    ...query,
    queryKey: [
      ...base,
      "quote",
      protocol,
      v3 ? wrapped.data : null,
      settings.fee,
      router,
      from.address,
      to?.address,
      input,
      settings.slip,
    ],
    enabled:
      canSimulate &&
      !!provider &&
      !!router &&
      !!to &&
      amount > 0n &&
      input === settled,
    queryFn: async () => {
      const q = v3
        ? await getV3Quote(
            provider!,
            router,
            account,
            wrapped.data!,
            from,
            to!,
            amount,
            Number(settings.fee),
          )
        : {
            fees: [] as number[],
            ...(await getQuote(provider!, router, from, to!, amount)),
          };
      return { ...q, min: deduct(q.out, bps(settings.slip)) };
    },
  });
  const q =
    !canSimulate || quote.isError || input !== settled ? undefined : quote.data;

  const reset = approve && !!funds.data?.allowance;
  const action = reset
    ? "清零旧授权"
    : approve
      ? "授权 " + from.symbol
      : "确认兑换";
  async function prepareRequest() {
    if (!provider || !to || !router) throw Error("请检查钱包和 Router");
    if (approve)
      return {
        to: from.address,
        data: erc20.encodeFunctionData("approve", [
          router,
          reset ? 0n : amount,
        ]),
      };
    if (!q) throw Error("请重新获取报价");
    const block = await provider.getBlock("latest");
    if (!block) throw Error("无法读取区块时间");
    return v3
      ? v3Request(
          router,
          from,
          to,
          amount,
          q.path,
          q.fees,
          q.min,
          account,
          block.timestamp + Number(settings.minutes) * 60,
        )
      : swapRequest(
          router,
          from,
          to,
          amount,
          q.path,
          q.min,
          account,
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
      account,
      q?.min.toString(),
      q?.path,
      q?.fees,
      approve,
      reset,
      settings.minutes,
    ],
    enabled:
      !!provider &&
      (!!q || needsApproval) &&
      !!to &&
      modal === "preview" &&
      !busy,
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
            : v3 && wrapped.isError
              ? "无法读取 Router 的 WETH9"
              : v3 && !wrapped.data
                ? "读取 Router 中…"
                : sameAsset
                  ? "请选择不同的币种"
                  : !q && !needsApproval
                    ? quote.isError
                      ? "报价失败"
                      : "报价中…"
                    : "";
  function select(side: "from" | "to", token: Token) {
    if (side === "from") {
      if (token.address.toLowerCase() === to?.address.toLowerCase()) setTo(from);
      setFrom(token);
    } else {
      if (token.address.toLowerCase() === from.address.toLowerCase()) {
        if (!to) return;
        setFrom(to);
      }
      setTo(token);
    }
    change("");
    show(null);
    notify("");
    clear("swap");
  }
  async function submit() {
    if ((!q && !needsApproval) || !provider || !to || busy || problem) return;
    lock(true);
    show(null);
    notify("正在模拟交易…");
    clear("swap");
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
      notify("");
      const label = reset ? "授权清零" : approve ? "授权" : "兑换";
      await track(
        "swap", tx, label,
        reset ? "授权清零成功，请继续授权" :
          approve ? "授权成功，请核对报价后兑换" : "兑换成功",
        () => {
          if (!approve) change(current => current === input ? "" : current);
          void funds.refetch();
          if (approve && !v3) void quote.refetch();
        },
      );
    } catch (e) {
      notify(
        isError(e, "ACTION_REJECTED")
          ? "已取消签名"
          : (approve
              ? "授权未提交"
              : v3
                ? "兑换未提交，请核对费率、滑点、余额及 SwapRouter02 地址"
                : "兑换未提交，请核对滑点、余额及 Router 兼容性") +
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
            <div className="sw-protocol">
              {["V2", "V3"].map((version) => (
                <button
                  key={version}
                  aria-pressed={version === protocol}
                  onClick={() => setProtocol(version)}
                >
                  {version}
                </button>
              ))}
            </div>
            <button
              className="cb-button"
              aria-label="兑换设置"
              onClick={options}
            >
              <ToolIcon name="settings" />
            </button>
          </div>
          <button className="sw-row sw-router" aria-haspopup="dialog"
            title={router} onClick={() => show("router")}>
            <ToolIcon name="exchange" /> Router
            <span className="sw-percent">{!router ? "未设置" : choice.custom ? "自定义" : "默认"}</span>
            <code>{router ? short(router) : "选择地址"}</code>
            <span aria-hidden="true">›</span>
          </button>
          {choice.custom && router && <p className="sw-warn">自定义 Router，授权前请核实合约地址。</p>}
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
          {v3 && (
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
          )}
          <div className="sw-row sw-line">
            <small>滑点容忍度</small>
            <button onClick={options}>{settings.slip}% ✎</button>
          </div>
          {+settings.slip >= 5 && (
            <p className="sw-warn">滑点较高，请核对最低到账量。</p>
          )}
          {needsApproval && !problem && router && (
            <p>
              V3 需要先授权本次支付数量，确认后自动模拟报价。兑换需另行确认。
            </p>
          )}
          {canSimulate && quote.isError && amount > 0n && (
            <p className="sw-warn">{quote.error.message.slice(0, 120)}</p>
          )}
          <button
            className="sw-primary"
            disabled={
              !!account &&
              !!router && (!!problem || quote.isFetching || funds.isFetching)
            }
            onClick={() => (!account ? openWalletModal() : !router ? show("router") : show("preview"))}
          >
            {busy
              ? "处理中…"
              : !account
                ? "连接钱包"
                : !router
                  ? "请设置 Router 地址"
                  : problem || (approve ? "预览授权" : "预览兑换")}
          </button>
        </fieldset>
        <div>
          {message && <p role="status">{message}</p>}
          <TransactionStatus check={check} />
          {check && <code className="mt-2 block break-all text-xs">{check.hash}</code>}
        </div>
      </article>
      {modal === "router" && (
        <Modal title="Router 设置" close={close}>
          <p>{networkName || "Ethereum"} · {routerKey}</p>
          <RouterSettings list={list} value={choice} close={close} save={next => {
            setChoices({ ...choices, [routerKey]: next });
            notify("");
            clear("swap");
            if (routerPrefix) {
              try {
                localStorage.setItem(routerPrefix + routerKey, JSON.stringify(next));
              } catch {
                notify("已应用 Router，但浏览器未能保存设置。");
              }
            }
            close();
          }} />
        </Modal>
      )}
      {(modal === "to" || modal === "from") && (
        <Modal title={modal === "from" ? "选择支付代币" : "选择接收代币"} close={close}>
          <TokenPicker selectWallet={() => { close(); openWalletModal(); }} builtins={[native, ...common, ...temporary]} from={from} to={to}
            side={modal} select={(token, warning) => {
              select(modal, token);
              if (warning) {
                remember([...temporary, token]);
                notify(warning);
              }
            }} />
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
            v3={v3}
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
              <p>
                有效期 {settings.minutes} 分钟 · 滑点 {settings.slip}%
              </p>
              {v3 ? (
                <p>V3 流动池费率 · {q?.fees.map(feeLabel).join(" → ")}</p>
              ) : (
                <p>
                  V2 报价未扣除代币转账费用，实际到账低于最低数量时交易会失败。
                </p>
              )}
            </>
          )}
          <button
            className="sw-primary"
            disabled={busy || !!problem || (!q && !needsApproval)}
            onClick={submit}
          >
            {action}
          </button>
        </Modal>
      )}
    </div>
  );
}
