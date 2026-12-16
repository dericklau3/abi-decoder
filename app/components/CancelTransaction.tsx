"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { formatUnits } from "ethers";
import { useChains, useConnection, usePublicClient } from "wagmi";
import { useWallet } from "./wallet/WalletProvider";
import { extractContractErrorMessage } from "./contract-interaction-utils";
import { bumpFee, loadCancellationContext, parseNonce, submitCancellation, directWalletRpc, type FeeInput } from "./cancel-transaction-utils";
import type { RawRpc } from "./encoder-transaction-utils";
import ToolIcon from "./ToolIcon";

const gwei = (value: bigint) => formatUnits(value, 9);
const emptyFee: FeeInput = { mode: "legacy", gasPrice: "", maxFee: "", priorityFee: "" };
type Snapshot = Awaited<ReturnType<typeof loadCancellationContext>>;

function FeeFields({ value, change, disabled, prefix }: { value: FeeInput; change: (value: FeeInput) => void; disabled: boolean; prefix: string }) {
  return value.mode === "legacy"
    ? <label className="tx-cancel-field">Gas Price (Gwei)<input id={prefix + "-price"} className="encoder-field" inputMode="decimal" value={value.gasPrice} onChange={(e) => change({ ...value, gasPrice: e.target.value })} disabled={disabled} placeholder="例如 3.6" /></label>
    : <div className="tx-cancel-fees">
      <label className="tx-cancel-field">Max Fee (Gwei)<input className="encoder-field" inputMode="decimal" value={value.maxFee} onChange={(e) => change({ ...value, maxFee: e.target.value })} disabled={disabled} /></label>
      <label className="tx-cancel-field">Priority Fee (Gwei)<input className="encoder-field" inputMode="decimal" value={value.priorityFee} onChange={(e) => change({ ...value, priorityFee: e.target.value })} disabled={disabled} /></label>
    </div>;
}

export default function CancelTransaction() {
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
    <div className="tool-heading"><span>Chainbox</span><h1>取消交易</h1><p>手动指定 Nonce 与费用，发送零金额自转账以替换未确认交易。</p></div>
    {account && chainId !== null && provider && rpc
      ? <CancelTransactionAccount key={contextKey} account={account} chainId={chainId} rpc={rpc} getDirectRpc={getDirectRpc} symbol={nativeCurrencySymbol} explorer={chain?.blockExplorers?.default.url} />
      : <section className="tx-cancel-card"><h2>手动取消交易</h2><p className="encoder-hint">{isConnecting ? "正在连接钱包…" : "连接钱包后查询当前地址的链上 Nonce 并手动取消交易。"}</p><button type="button" className="primary-button mt-4" onClick={openWalletModal} disabled={isConnecting}>连接钱包</button></section>}
  </div>;
}

function CancelTransactionAccount({ account, chainId, rpc, getDirectRpc, symbol, explorer }: {
  account: string; chainId: number; rpc: RawRpc; getDirectRpc: () => Promise<RawRpc>; symbol: string; explorer?: string;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [manualNonce, setManualNonce] = useState<string | null>(null);
  const [manualFee, setManualFee] = useState<{ mode: FeeInput["mode"]; gasPrice: string | null; maxFee: string | null; priorityFee: string | null }>({ ...emptyFee, gasPrice: null, maxFee: null, priorityFee: null });
  const [manualGas, setManualGas] = useState("21000");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; hash?: string } | null>(null);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const lock = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const refresh = useCallback(() => setRefreshIndex((v) => v + 1), []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await loadCancellationContext(rpc, chainId, account);
        if (stopped) return;
        setSnapshot(next);
        setError("");
      } catch (err) {
        if (!stopped) setError(extractContractErrorMessage(err));
      } finally {
        if (!stopped) { timer = setTimeout(poll, 5000); }
      }
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [rpc, chainId, account, refreshIndex]);

  const nonce = manualNonce ?? snapshot?.latest.toString() ?? "";
  const suggestedPrice = snapshot?.gasPrice != null ? gwei(bumpFee(snapshot.gasPrice, 20)) : "";
  const resolvedManualFee = { ...manualFee, gasPrice: manualFee.gasPrice ?? suggestedPrice, maxFee: manualFee.maxFee ?? suggestedPrice, priorityFee: manualFee.priorityFee ?? "" };
  const adjustNonce = (delta: bigint) => {
    try { const next = parseNonce(nonce) + delta; if (next >= (snapshot?.latest ?? 0n)) setManualNonce(next.toString()); } catch { /* invalid input */ }
  };
  async function send() {
    if (lock.current || !snapshot || error) return;
    lock.current = true; setBusy(true); setFeedback(null);
    try {
      const targetNonce = parseNonce(nonce);
      if (targetNonce < snapshot.latest) throw new Error("此 Nonce 已确认，请刷新");
      const direct = await getDirectRpc();
      const hash = await submitCancellation(direct, {
        account, chainId, nonce: targetNonce, gas: manualGas, fee: resolvedManualFee,
      }, () => mounted.current);
      if (mounted.current) {
        setFeedback({ text: "替换交易已提交，等待链上确认；原交易仍可能先上链。", hash });
        refresh();
      }
    } catch (err) {
      if (mounted.current) setFeedback({ text: extractContractErrorMessage(err) });
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const txLink = (hash: string) => explorer ? explorer.replace(/\/$/, "") + "/tx/" + hash : undefined;
  return <div className="tx-cancel-main">
      <section className="tx-cancel-card">
        <div className="section-title"><h2>手动取消交易</h2><button type="button" className="text-button" onClick={refresh} disabled={busy}>刷新</button></div>
        <p className="encoder-hint">指定原交易的 Nonce，并提高费用发送 0 {symbol} 自转账替换原交易。</p>
        <div className="tx-cancel-nonce-banner"><ToolIcon name="wallet" size={17} /><span>最后已确认的 Nonce：<strong>{snapshot ? (snapshot.latest > 0n ? (snapshot.latest - 1n).toString() : "尚无") : "—"}</strong></span><span>链上下一笔 Nonce：<strong>{snapshot?.latest.toString() ?? "—"}</strong></span></div>
        <div className="tx-cancel-manual-grid">
          <label className="tx-cancel-field">取消用的 Nonce<div className="tx-cancel-stepper"><button type="button" disabled={busy || !snapshot} onClick={() => adjustNonce(-1n)}>−</button><input aria-label="取消用的 Nonce" className="encoder-field" inputMode="numeric" value={nonce} onChange={(e) => setManualNonce(e.target.value)} disabled={busy} /><button type="button" disabled={busy || !snapshot} onClick={() => adjustNonce(1n)}>＋</button></div></label>
          <div><label className="tx-cancel-field">费用类型<select className="encoder-field" value={manualFee.mode} onChange={(e) => setManualFee({ ...manualFee, mode: e.target.value as FeeInput["mode"] })} disabled={busy}><option value="legacy">Gas Price</option><option value="dynamic">EIP-1559</option></select></label><FeeFields prefix="manual" value={resolvedManualFee} change={setManualFee} disabled={busy} /></div>
          <label className="tx-cancel-field">Gas Limit<input className="encoder-field" inputMode="numeric" value={manualGas} onChange={(e) => setManualGas(e.target.value)} disabled={busy} /></label>
        </div>
        <p className="encoder-hint">默认使用链上 latest Nonce（最后已确认的 Nonce + 1），费用建议来自当前节点而非原交易；若节点拒绝替换，请提高费用。没有原交易时会消耗该 Nonce 和手续费。</p>
        <p className="encoder-hint">发送前请在钱包确认页核对 Nonce 与费用。钱包可能修改这些参数。</p>
        {error && <p className="encoder-feedback error" role="alert">查询失败：{error}</p>}
        {!snapshot && !error && <p className="encoder-hint" role="status">正在查询链上 Nonce…</p>}
        <button type="button" className="primary-button tx-cancel-wide" disabled={busy || !snapshot || Boolean(error)} onClick={() => void send()}>{busy ? "等待钱包确认…" : "发送取消交易 (0 " + symbol + ")"}</button>
        {feedback && <div className={"encoder-feedback encoder-tx-status" + (feedback.hash ? "" : " error")} role="status">{feedback.text}{feedback.hash && <div className="tx-cancel-hash"><code>{feedback.hash}</code>{txLink(feedback.hash) && <a href={txLink(feedback.hash)} target="_blank" rel="noreferrer">查看 ↗</a>}</div>}</div>}
      </section>
      <section className="tx-cancel-card tx-cancel-help"><h2>使用说明</h2><p>使用与原交易相同的 Nonce，向自己的地址发送 0 金额交易。先被打包的交易生效，已上链的交易无法取消。</p><p>本工具不会查询待打包交易。请在钱包中核对原交易的 Nonce 和费用；取消交易也会消耗手续费。</p></section>
  </div>;
}
