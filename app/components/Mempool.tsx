"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { formatUnits } from "ethers";
import { useChains, useConnection, usePublicClient } from "wagmi";
import { useWallet } from "./wallet/WalletProvider";
import { extractContractErrorMessage } from "./contract-interaction-utils";
import { bumpFee, loadMempool, parseNonce, submitReplacement, directWalletRpc, readBroadcast, type BroadcastComparison, type PendingTransaction, type FeeInput } from "./mempool-utils";
import type { RawRpc } from "./encoder-transaction-utils";
import ToolIcon from "./ToolIcon";

const short = (hash: string) => hash.slice(0, 10) + "…" + hash.slice(-6);
const gwei = (value: bigint) => formatUnits(value, 9);
const emptyFee: FeeInput = { mode: "legacy", gasPrice: "", maxFee: "", priorityFee: "" };
type Selection = { tx: PendingTransaction; action: "speed" | "cancel" };
type Snapshot = Awaited<ReturnType<typeof loadMempool>>;

function feeFor(tx: PendingTransaction, percent: number): FeeInput {
  return tx.type === 2n
    ? { mode: "dynamic", gasPrice: "", maxFee: gwei(bumpFee(tx.maxFeePerGas ?? tx.gasPrice, percent)), priorityFee: gwei(bumpFee(tx.maxPriorityFeePerGas ?? 0n, percent)) }
    : { ...emptyFee, gasPrice: gwei(bumpFee(tx.gasPrice, percent)) };
}
function FeeFields({ value, change, disabled, prefix }: { value: FeeInput; change: (value: FeeInput) => void; disabled: boolean; prefix: string }) {
  return value.mode === "legacy"
    ? <label className="mp-field">Gas Price (Gwei)<input id={prefix + "-price"} className="encoder-field" inputMode="decimal" value={value.gasPrice} onChange={(e) => change({ ...value, gasPrice: e.target.value })} disabled={disabled} placeholder="例如 3.6" /></label>
    : <div className="mp-fees">
      <label className="mp-field">Max Fee (Gwei)<input className="encoder-field" inputMode="decimal" value={value.maxFee} onChange={(e) => change({ ...value, maxFee: e.target.value })} disabled={disabled} /></label>
      <label className="mp-field">Priority Fee (Gwei)<input className="encoder-field" inputMode="decimal" value={value.priorityFee} onChange={(e) => change({ ...value, priorityFee: e.target.value })} disabled={disabled} /></label>
    </div>;
}

export default function Mempool() {
  const wallet = useWallet();
  const connection = useConnection();
  const connector = connection.connector;
  const { provider, account, chainId, nativeCurrencySymbol, isConnecting, openWalletModal } = wallet;
  const chains = useChains();
  const chain = chains.find((item) => item.id === chainId);
  const publicClient = usePublicClient({ chainId: chain?.id });
  const rpc = useMemo<RawRpc | null>(() => chain && publicClient?.chain?.id === chain.id
    ? { send: (method, params) => publicClient.request({ method, params } as never, { retryCount: 0 }) }
    : provider, [chain, publicClient, provider]);
  const contextKey = account.toLowerCase() + ":" + chainId + ":" + (connector?.uid ?? "");
  const getDirectRpc = useCallback(async () => {
    if (!connector) throw new Error("钱包未连接");
    return directWalletRpc(await connector.getProvider());
  }, [connector]);
  return <div className="tool-page">
    <div className="tool-heading"><span>Chainbox</span><h1>交易池 (Mempool)</h1><p>查看当前钱包的待打包交易，支持加速、取消和手动 Nonce 替换。</p></div>
    {account && chainId !== null && provider && rpc
      ? <MempoolAccount key={contextKey} account={account} chainId={chainId} provider={provider} rpc={rpc} getDirectRpc={getDirectRpc} walletName={connector?.name ?? "当前钱包"} symbol={nativeCurrencySymbol} explorer={chain?.blockExplorers?.default.url} />
      : <section className="mp-card"><h2>我的交易</h2><p className="encoder-hint">{isConnecting ? "正在连接钱包…" : "连接钱包后查看当前网络的交易池。"}</p><button type="button" className="primary-button mt-4" onClick={openWalletModal} disabled={isConnecting}>连接钱包</button></section>}
  </div>;
}

function MempoolAccount({ account, chainId, provider, rpc, getDirectRpc, walletName, symbol, explorer }: {
  account: string; chainId: number; provider: RawRpc; rpc: RawRpc; getDirectRpc: () => Promise<RawRpc>; walletName: string; symbol: string; explorer?: string;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [manualNonce, setManualNonce] = useState("");
  const [manualFee, setManualFee] = useState<FeeInput>(emptyFee);
  const [manualGas, setManualGas] = useState("21000");
  const [selected, setSelected] = useState<Selection | null>(null);
  const [fee, setFee] = useState<FeeInput>(emptyFee);
  const [preset, setPreset] = useState<number | null>(20);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; hash?: string } | null>(null);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [diagnostic, setDiagnostic] = useState<{ request: Record<string, unknown>; hash?: string } | null>(null);
  const [comparison, setComparison] = useState<BroadcastComparison | null>(null);
  const [checkError, setCheckError] = useState("");
  const [checkIndex, setCheckIndex] = useState(0);
  const lock = useRef(false);
  const mounted = useRef(false);
  const firstSeen = useRef(new Map<string, number>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const refresh = useCallback(() => setRefreshIndex((v) => v + 1), []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let count = 0;
    async function poll() {
      try {
        const next = await loadMempool(rpc, chainId, account, count++ % 4 === 0, provider);
        if (stopped) return;
        const now = Date.now();
        next.rows = next.rows.map((tx) => {
          const seenAt = tx.seenAt ?? firstSeen.current.get(tx.hash) ?? now;
          firstSeen.current.set(tx.hash, seenAt);
          return { ...tx, seenAt };
        });
        // Pending-block fallback is only sampled periodically; retain a row
        // until a subsequent full sample or its nonce is consumed.
        setSnapshot((prev) => {
          if (next.poolSupported || next.blockSupported || !prev) return next;
          const merged = new Map(prev.rows.filter((tx) => tx.nonce >= next.latest).map((tx) => [tx.hash, tx]));
          next.rows.forEach((tx) => merged.set(tx.hash, tx));
          return { ...next, rows: [...merged.values()].sort((a,b) => a.nonce < b.nonce ? -1 : a.nonce > b.nonce ? 1 : 0) };
        });
        setError("");
      } catch (err) {
        if (!stopped) setError(extractContractErrorMessage(err));
      } finally {
        if (!stopped) { setLoading(false); timer = setTimeout(poll, 5000); }
      }
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [rpc, provider, chainId, account, refreshIndex]);

  useEffect(() => {
    if (!diagnostic?.hash) return;
    const { hash, request } = diagnostic;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    async function check() {
      attempts++;
      try {
        let result = await readBroadcast(rpc, chainId, hash!, request);
        if (!result && provider !== rpc) {
          try { result = await readBroadcast(provider, chainId, hash!, request); } catch { /* Public node may not see a private broadcast. */ }
        }
        if (stopped) return;
        setComparison(result);
        setCheckError("");
        if (result && result.status !== "incomplete") return;
      } catch (err) {
        if (stopped) return;
        setCheckError(extractContractErrorMessage(err));
      }
      if (!stopped && attempts < 30) timer = setTimeout(check, 4000);
      else if (!stopped) setCheckError("暂未完成核对，可手动重试；这不代表交易失败。");
    }
    void check();
    return () => { stopped = true; if (timer !== undefined) clearTimeout(timer); };
  }, [diagnostic, rpc, provider, chainId, checkIndex]);

  const nonce = manualNonce || snapshot?.latest.toString() || "";
  const suggestedPrice = snapshot?.gasPrice != null ? gwei(bumpFee(snapshot.gasPrice, 20)) : "";
  const resolvedManualFee = { ...manualFee, gasPrice: manualFee.gasPrice || suggestedPrice, maxFee: manualFee.maxFee || suggestedPrice, priorityFee: manualFee.priorityFee || "" };
  const select = (tx: PendingTransaction, action: Selection["action"]) => {
    setSelected({ tx, action }); setPreset(20); setFee(feeFor(tx, 20)); setFeedback(null);
  };
  const adjustNonce = (delta: bigint) => {
    try { const next = parseNonce(nonce) + delta; if (next >= (snapshot?.latest ?? 0n)) setManualNonce(next.toString()); } catch { /* invalid input */ }
  };
  async function send(action: "cancel" | "speed", original?: PendingTransaction) {
    if (lock.current || !snapshot) return;
    lock.current = true; setBusy(true); setFeedback(null);
    setDiagnostic(null); setComparison(null); setCheckError("");
    try {
      const targetNonce = original?.nonce ?? parseNonce(nonce);
      if (targetNonce < snapshot.latest) throw new Error("此 Nonce 已确认，请刷新");
      const direct = await getDirectRpc();
      const hash = await submitReplacement(direct, {
        account, chainId, nonce: targetNonce, action, original,
        gas: original ? (action === "speed" ? original.gas.toString() : "21000") : manualGas,
        fee: original ? fee : resolvedManualFee,
      }, () => mounted.current, (request) => {
        if (mounted.current) setDiagnostic({ request });
      });
      if (mounted.current) {
        setDiagnostic((previous) => previous ? { ...previous, hash } : null);
        setFeedback({ text: "替换交易已提交，正在核对实际广播参数；不代表原交易已取消。", hash });
        setSelected(null);
        refresh();
      }
    } catch (err) {
      if (mounted.current) setFeedback({ text: extractContractErrorMessage(err) });
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const rows = snapshot?.rows ?? [];
  const txLink = (hash: string) => explorer ? explorer.replace(/\/$/, "") + "/tx/" + hash : undefined;
  return <div className={"mp-layout" + (selected ? " has-selection" : "")}>
    <div className="mp-main">
      <section className="mp-card">
        <div className="section-title"><h2>我的交易 <span className="parameter-index">{rows.length}</span></h2><button type="button" className="text-button" onClick={refresh} disabled={busy}>刷新</button></div>
        <div className="mp-table-wrap">
          <table className="mp-table"><thead><tr>{["状态","Tx Hash","Nonce","类型","Gas Price / Max Fee","Gas Limit","时间","操作"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{rows.map((tx) => <tr key={tx.hash} className={selected?.tx.hash === tx.hash ? "mp-selected" : ""}>
              <td><span className="mp-pending"><span className="encoder-tx-spinner" />{tx.queued ? "排队中" : "待打包"}</span></td>
              <td><div className="mp-hash">{txLink(tx.hash) ? <a href={txLink(tx.hash)} target="_blank" rel="noreferrer" title={tx.hash}>{short(tx.hash)}</a> : <code title={tx.hash}>{short(tx.hash)}</code>}<button type="button" className="icon-button" aria-label="复制交易哈希" onClick={() => { void navigator.clipboard.writeText(tx.hash).catch(() => {}); }}><ToolIcon name="copy" size={13} /></button></div></td>
              <td>{tx.nonce.toString()}</td><td>{tx.to === null ? "部署合约" : tx.data === "0x" ? "转账" : "合约调用"}</td>
              <td>{gwei(tx.maxFeePerGas ?? tx.gasPrice)} Gwei</td><td>{tx.gas.toString()}</td><td>{Math.max(0, Math.floor((Date.now() - (tx.seenAt ?? Date.now())) / 60000))} 分钟前</td>
              <td><div className="mp-row-actions"><button type="button" className="mp-outline" disabled={busy || ![0n,1n,2n].includes(tx.type)} onClick={() => select(tx,"speed")}>加速</button><button type="button" className="mp-outline danger" disabled={busy || ![0n,1n,2n].includes(tx.type)} onClick={() => select(tx,"cancel")}>取消</button></div></td>
            </tr>)}</tbody>
          </table>
          {!rows.length && <div className="mp-empty">{loading ? "正在查询待打包交易…" : "当前节点未查询到待打包交易"}</div>}
        </div>
        {error && <p className="encoder-feedback error" role="alert">查询失败：{error}</p>}
        <p className="encoder-hint">{snapshot?.poolSupported ? "来源：节点地址交易池；仅展示该节点可见的未确认交易。" : "当前节点未开放完整地址交易池，使用 Pending Block 与本地已提交 Hash 进行补充查询，结果可能不完整。"}</p>
        {snapshot?.pending != null && snapshot.pending > snapshot.latest && <p className="encoder-hint">节点 Pending Nonce：{snapshot.pending.toString()}；连续可执行的未确认 Nonce 数：{(snapshot.pending - snapshot.latest).toString()}。</p>}
      </section>
      <section className="mp-card">
        <div className="section-title"><h2>手动取消交易</h2></div>
        <p className="encoder-hint">即使上方未显示交易，也可指定 Nonce 并提高费用发送 0 {symbol} 自转账替换原交易。</p>
        <div className="mp-nonce-banner"><ToolIcon name="wallet" size={17} /><span>当前地址最后已使用的 Nonce：<strong>{snapshot ? (snapshot.latest > 0n ? (snapshot.latest - 1n).toString() : "尚无") : "—"}</strong></span><span>下一笔 Nonce：<strong>{snapshot?.latest.toString() ?? "—"}</strong></span></div>
        <div className="mp-manual-grid">
          <label className="mp-field">取消用的 Nonce<div className="mp-stepper"><button type="button" disabled={busy || !snapshot} onClick={() => adjustNonce(-1n)}>−</button><input aria-label="取消用的 Nonce" className="encoder-field" inputMode="numeric" value={nonce} onChange={(e) => setManualNonce(e.target.value)} disabled={busy} /><button type="button" disabled={busy || !snapshot} onClick={() => adjustNonce(1n)}>＋</button></div></label>
          <div><label className="mp-field">费用类型<select className="encoder-field" value={manualFee.mode} onChange={(e) => setManualFee({ ...manualFee, mode: e.target.value as FeeInput["mode"] })} disabled={busy}><option value="legacy">Gas Price</option><option value="dynamic">EIP-1559</option></select></label><FeeFields prefix="manual" value={resolvedManualFee} change={setManualFee} disabled={busy} /></div>
          <label className="mp-field">Gas Limit<input className="encoder-field" inputMode="numeric" value={manualGas} onChange={(e) => setManualGas(e.target.value)} disabled={busy} /></label>
        </div>
        <p className="encoder-hint">默认使用链上 latest Nonce，费用建议来自当前节点而非原交易；若节点拒绝替换，请提高费用。没有原交易时会消耗该 Nonce 和手续费。</p>
        <p className="encoder-hint">发送前请在钱包确认页核对 Nonce 与费用。钱包可能修改这些参数。</p>
        <button type="button" className="primary-button mp-wide" disabled={busy || !snapshot || Boolean(error)} onClick={() => void send("cancel")}>{busy ? "等待钱包确认…" : "发送取消交易 (0 " + symbol + ")"}</button>
        {feedback && <div className={"encoder-feedback encoder-tx-status" + (feedback.hash ? "" : " error")} role="status">{feedback.text}{feedback.hash && <div className="mp-hash"><code>{feedback.hash}</code>{txLink(feedback.hash) && <a href={txLink(feedback.hash)} target="_blank" rel="noreferrer">查看 ↗</a>}</div>}</div>}
      </section>
      {diagnostic && <section className="mp-card">
        <div className="section-title"><h2>钱包交易参数核对</h2>{diagnostic.hash && <button type="button" className="text-button" onClick={() => setCheckIndex((v) => v + 1)}>重新查询</button>}</div>
        <p className="encoder-hint">调用方式：{walletName} 原始 Provider.request · eth_sendTransaction（未经过 ethers 或 viem 发送层）</p>
        <div className="mp-nonce-banner">
          <span>请求 Nonce：<strong>{BigInt(String(diagnostic.request.nonce)).toString()}</strong></span>
          <span>{diagnostic.request.gasPrice != null ? "Gas Price" : "Max Fee"}：<strong>{gwei(BigInt(String(diagnostic.request.gasPrice ?? diagnostic.request.maxFeePerGas)))} Gwei</strong></span>
          <span>Gas Limit：<strong>{BigInt(String(diagnostic.request.gas)).toString()}</strong></span>
        </div>
        <details open><summary className="text-button">实际传入钱包的 JSON-RPC 参数</summary>
          <pre className="encoder-tx-data">{JSON.stringify({ method: "eth_sendTransaction", params: [diagnostic.request] }, null, 2)}</pre>
          <button type="button" className="text-button" onClick={() => { void navigator.clipboard.writeText(JSON.stringify({ method: "eth_sendTransaction", params: [diagnostic.request] }, null, 2)).catch(() => {}); }}>复制请求参数</button>
        </details>
        {diagnostic.hash && <div className="encoder-tx-status">
          <p className="mp-hash"><code>{diagnostic.hash}</code></p>
          {!comparison && <p className="encoder-hint">已获得 Hash，等待 RPC 查询到广播交易。</p>}
          {comparison && <>
            <div className={"encoder-feedback" + (comparison.status === "mismatch" ? " error" : "")} role="status">{comparison.status === "mismatch" ? "实际广播参数与请求不一致，请检查钱包设置；不能据此认定原交易已取消。" : comparison.status === "match" ? "已返回的交易参数与请求一致（不代表已确认或取消成功）。" : "RPC 未返回全部参数，尚不能确认一致。"}</div>
            <div className="mp-table-wrap"><table className="mp-table"><thead><tr><th>参数</th><th>请求值</th><th>实际值</th><th>核对</th></tr></thead><tbody>{comparison.fields.map((field) => <tr key={field.name}><td>{field.name}</td><td>{field.requested}</td><td>{field.actual}</td><td style={{ color: field.state === "mismatch" ? "#bb454d" : field.state === "match" ? "#13845b" : "#718378" }}>{field.state === "mismatch" ? "不一致" : field.state === "match" ? "一致" : "未知"}</td></tr>)}</tbody></table></div>
          </>}
          {checkError && <p className="encoder-hint">{checkError}</p>}
        </div>}
      </section>}
      <section className="mp-card mp-help"><h2>使用说明</h2><p>加速：保留原 Nonce、目标、金额和 Data，仅提高费用。</p><p>取消：使用相同 Nonce 发送给自己的 0 金额交易，先被打包的交易生效。已经上链的交易无法取消。</p><p>待打包时间为本地首次发现时间，非网络广播时间。公共 RPC 无法保证看到全部交易。</p></section>
    </div>
    {selected && <aside className="mp-card mp-adjust">
      <div className="section-title"><h2>调整交易</h2><button type="button" className="icon-button" disabled={busy} onClick={() => setSelected(null)} aria-label="关闭调整交易"><ToolIcon name="close" /></button></div>
      <span className="mp-pending"><span className="encoder-tx-spinner" />待打包</span>
      <dl className="result-meta">
        <div><dt>Tx Hash</dt><dd title={selected.tx.hash}>{short(selected.tx.hash)}</dd></div>
        <div><dt>Nonce</dt><dd>{selected.tx.nonce.toString()}</dd></div>
        <div><dt>原 {selected.tx.type === 2n ? "Max Fee" : "Gas Price"}</dt><dd>{gwei(selected.tx.maxFeePerGas ?? selected.tx.gasPrice)} Gwei</dd></div>
        {selected.tx.type === 2n && <div><dt>原 Priority Fee</dt><dd>{gwei(selected.tx.maxPriorityFeePerGas ?? 0n)} Gwei</dd></div>}
        <div><dt>Gas Limit</dt><dd>{selected.tx.gas.toString()}</dd></div>
      </dl>
      <div className="mp-action-choice"><button type="button" aria-pressed={selected.action === "speed"} disabled={busy} onClick={() => setSelected({ ...selected, action: "speed" })}>加速交易<small>保留原交易内容</small></button><button type="button" aria-pressed={selected.action === "cancel"} disabled={busy} onClick={() => setSelected({ ...selected, action: "cancel" })}>取消交易<small>相同 Nonce 的 0 金额自转账</small></button></div>
      <h3>新的交易费用</h3>
      <div className="mp-presets">{[10,20,50,100].map((p) => <button type="button" key={p} aria-pressed={preset === p} disabled={busy} onClick={() => { setPreset(p); setFee(feeFor(selected.tx,p)); }}>+{p}%</button>)}<button type="button" aria-pressed={preset === null} disabled={busy} onClick={() => setPreset(null)}>自定义</button></div>
      <FeeFields prefix="replacement" value={fee} change={(v) => { setPreset(null); setFee(v); }} disabled={busy} />
      <div className="mp-help mp-help-inner">费用必须高于原交易，节点最低涨幅可能不同；取消交易也会消耗手续费，且不能保证替换成功。</div>
      {feedback && !feedback.hash && <p role="alert" className="encoder-feedback error">{feedback.text}</p>}
      <div className="mp-row-actions"><button type="button" className="mp-outline" disabled={busy} onClick={() => setSelected(null)}>关闭</button><button type="button" className="primary-button" disabled={busy || Boolean(error) || !snapshot || selected.tx.nonce < snapshot.latest} onClick={() => void send(selected.action,selected.tx)}>{busy ? "等待钱包确认…" : selected.action === "speed" ? "确认加速" : "确认取消"}</button></div>
    </aside>}
  </div>;
}
