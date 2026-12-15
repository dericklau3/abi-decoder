"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useChains, usePublicClient } from "wagmi";
import { useWallet } from "./wallet/WalletProvider";
import { extractContractErrorMessage } from "./contract-interaction-utils";
import { buildRawTransaction, simulateRawTransaction, sendRawTransaction, readRawReceipt, type RawReceiptStatus } from "./encoder-transaction-utils";
import ToolIcon from "./ToolIcon";
import { rememberPendingHash } from "./mempool-utils";

type SentTransaction = {
  hash: string;
  chainId: number;
  network: string;
  explorer?: string;
  readStatus: () => Promise<RawReceiptStatus>;
};

function TransactionReceipt({ record }: { record: SentTransaction }) {
  const [status, setStatus] = useState<RawReceiptStatus>("pending");
  const [queryUnavailable, setQueryUnavailable] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      let delay = 3000;
      try {
        const next = await record.readStatus();
        if (stopped) return;
        setQueryUnavailable(false);
        setStatus(next);
        if (next !== "pending") return;
      } catch {
        // An RPC outage or wallet network switch is not an on-chain failure.
        if (stopped) return;
        setQueryUnavailable(true);
        delay = 8000;
      }
      if (!stopped) timer = setTimeout(poll, delay);
    }
    void poll();
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [record]);

  const label = status === "success" ? "交易成功" : status === "failed" ? "交易失败（已上链）" : queryUnavailable ? "已提交，暂无法查询，正在重试…" : "已提交，等待链上确认…";
  return (
    <div className="encoder-tx-receipt" role="status">
      <strong>{label}</strong><p>{record.network}</p>
      <div className="encoder-tx-hash">
        <code>{record.hash}</code>
        <span className={"encoder-tx-indicator " + status} title={label} aria-label={label} role="img">
          {status === "pending" ? <span className="encoder-tx-spinner" aria-hidden="true" /> : <ToolIcon name={status === "success" ? "check" : "close"} size={13} />}
        </span>
      </div>
      <div className="encoder-tx-actions">
        <button type="button" className="text-button" onClick={() => { void navigator.clipboard.writeText(record.hash).catch(() => {}); }}>复制 TxHash</button>
        {record.explorer && <a className="text-button" href={record.explorer.replace(/\/$/, "") + "/tx/" + record.hash} target="_blank" rel="noreferrer">区块浏览器 ↗</a>}
      </div>
    </div>
  );
}

export default function EncoderTransaction({ calldata }: { calldata: string }) {
  const { provider, account, chainId, networkName, nativeCurrencySymbol, openWalletModal, isConnecting } = useWallet();
  const chains = useChains();
  const chain = chains.find((item) => item.id === chainId);
  const decimals = chain?.nativeCurrency.decimals ?? 18;
  const publicClient = usePublicClient({ chainId: chain?.id });
  const [open, setOpen] = useState(true);
  const [to, setTo] = useState("");
  const [value, setValue] = useState("0");
  const [customGas, setCustomGas] = useState(false);
  const [gas, setGas] = useState("");
  const [busy, setBusy] = useState<"simulate" | "send" | null>(null);
  const lock = useRef(false);
  const draft = useMemo(() => {
    if (!provider || !account || chainId === null || !calldata) return null;
    try {
      return { provider, tx: buildRawTransaction({ chainId, account, to, data: calldata, value, decimals, gas: customGas ? gas : "" }), error: "" };
    } catch (error) {
      return { provider, tx: null, error: extractContractErrorMessage(error) };
    }
  }, [provider, account, chainId, calldata, to, value, decimals, customGas, gas]);
  const latest = useRef<typeof draft>(null);
  useLayoutEffect(() => {
    latest.current = draft;
    return () => { latest.current = null; };
  }, [draft]);
  const [simulation, setSimulation] = useState<{ draft: typeof draft; gas: string; estimate: bigint; returnData: string } | null>(null);
  const [failure, setFailure] = useState<{ draft: typeof draft; message: string } | null>(null);
  const [sent, setSent] = useState<SentTransaction[]>([]);
  const approved = simulation && simulation.draft === draft && draft?.tx ? simulation : null;
  const error = failure && failure.draft === draft ? failure.message : "";
  const ready = Boolean(draft?.tx && (!customGas || gas.trim()) && !busy && !isConnecting);

  async function simulate() {
    if (!draft?.tx || !ready || lock.current) return;
    const snapshot = draft;
    const tx = draft.tx;
    lock.current = true;
    setBusy("simulate");
    setSimulation(null);
    setFailure(null);
    try {
      const result = await simulateRawTransaction(snapshot.provider, tx);
      if (latest.current === snapshot) setSimulation({ draft: snapshot, ...result });
    } catch (err) {
      if (latest.current === snapshot) setFailure({ draft: snapshot, message: "模拟失败：" + extractContractErrorMessage(err) });
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  async function send() {
    if (!draft?.tx || !ready || lock.current) return;
    const snapshot = draft;
    const tx = draft.tx;
    lock.current = true;
    setBusy("send");
    setFailure(null);
    const explorer = chain?.blockExplorers?.default.url;
    // Keep the original chain's public client, even if the wallet switches
    // networks while this transaction is pending.
    const receiptClient = publicClient?.chain?.id === tx.chainId ? publicClient : undefined;
    try {
      const hash = await sendRawTransaction(snapshot.provider, tx, () => latest.current === snapshot);
      rememberPendingHash(tx.chainId, tx.from, hash);
      const record: SentTransaction = {
        hash, chainId: tx.chainId, network: networkName || "Chain #" + tx.chainId, explorer,
        readStatus: async () => {
          if (!receiptClient) return readRawReceipt(snapshot.provider, tx.chainId, hash);
          // getTransactionReceipt throws while the receipt is not yet available.
          try {
            const receipt = await receiptClient.getTransactionReceipt({ hash: hash as `0x${string}` });
            return receipt.status === "success" ? "success" : "failed";
          } catch (error) {
            if (error instanceof Error && error.name === "TransactionReceiptNotFoundError") return "pending";
            throw error;
          }
        },
      };
      setSent((previous) => [record, ...previous.filter((item) => item.hash !== hash || item.chainId !== tx.chainId)]);
    } catch (err) {
      if (latest.current === snapshot) setFailure({ draft: snapshot, message: "发送未完成：" + extractContractErrorMessage(err) });
    } finally {
      // Only lock while requesting a wallet signature and transaction hash.
      // Receipt polling is independent and does not prevent another send.
      lock.current = false;
      setBusy(null);
    }
  }

  return (
    <div className="encoder-transaction" aria-label="发起交易">
      <div className="section-title">
        <h2><span className="step-number">03</span>发起交易</h2>
        <button type="button" className="text-button" aria-expanded={open} aria-controls="encoder-transaction-body" onClick={() => setOpen(!open)}>{open ? "收起" : "展开"}</button>
      </div>
      {open && <div id="encoder-transaction-body">
        <p className="encoder-hint">直接使用完整 Calldata 交互，无需导入 ABI。</p>
        <div className="encoder-tx-wallet">
          <div><span className="encoder-label">网络</span><strong>{chainId !== null ? (networkName || "Chain #" + chainId) + " · #" + chainId : "未连接"}</strong></div>
          <button type="button" className="text-button" disabled={Boolean(busy) || isConnecting} onClick={openWalletModal}><ToolIcon name="wallet" size={15} />{account ? "切换网络 / 钱包" : "连接钱包"}</button>
        </div>
        <label htmlFor="encoder-tx-from" className="encoder-label">From · 发送地址</label>
        <input id="encoder-tx-from" className="encoder-field" value={account} placeholder="连接钱包后自动获取" readOnly />
        <label htmlFor="encoder-tx-to" className="encoder-label">To · 目标合约地址</label>
        <input id="encoder-tx-to" className="encoder-field" value={to} onChange={(e) => setTo(e.target.value)} placeholder="0x…" spellCheck={false} disabled={Boolean(busy)} />
        <label htmlFor="encoder-tx-value" className="encoder-label">Value · 附带原生币</label>
        <div className="encoder-tx-value"><input id="encoder-tx-value" className="encoder-field" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} disabled={Boolean(busy)} /><span>{nativeCurrencySymbol}</span></div>
        {!chain && account && <p className="encoder-hint">未预设的 EVM 网络按 18 位原生币精度处理，请核对。</p>}
        <div className="encoder-label">Data · 交易数据</div>
        <pre className="encoder-tx-data">{calldata || "等待生成包含 Selector 的 Calldata"}</pre>
        <div className="encoder-label">Gas Limit</div>
        <div className="segmented-tabs" role="group" aria-label="Gas Limit 模式">
          <button type="button" aria-pressed={!customGas} disabled={Boolean(busy)} onClick={() => setCustomGas(false)}>自动估算</button>
          <button type="button" aria-pressed={customGas} disabled={Boolean(busy)} onClick={() => setCustomGas(true)}>自定义</button>
        </div>
        {customGas && <input className="encoder-field encoder-tx-gas" aria-label="自定义 Gas Limit" inputMode="numeric" value={gas} onChange={(e) => setGas(e.target.value)} placeholder="例如 100000" disabled={Boolean(busy)} />}
        {draft?.error && to.trim() && <p className="encoder-hint" role="alert">{draft.error}</p>}
        {approved && <div className="encoder-feedback encoder-tx-status" role="status">
          <strong><ToolIcon name="check" size={13} /> 模拟成功（未发送）</strong>
          <p>估算 Gas：{approved.estimate.toString()} · 建议 Gas Limit：{BigInt(approved.gas).toString()}</p>
          <details><summary>模拟返回数据</summary><code>{approved.returnData}</code></details>
          <p>仅验证当前状态下 EVM 调用未回滚；未解析返回值或验证业务结果。</p>
        </div>}
        {error && <div className="encoder-feedback error encoder-tx-status" role="alert">{error}</div>}
        <div className="result-actions encoder-tx-actions">
          <button type="button" className="encoder-tx-secondary" disabled={!ready} onClick={simulate}>{busy === "simulate" ? "模拟中…" : "模拟交易"}</button>
          <button type="button" className="primary-button" disabled={!ready} onClick={send}>{busy === "send" ? "等待钱包确认…" : "发送交易"}<ToolIcon name="arrow" size={15} /></button>
        </div>
        <p className="encoder-hint">模拟交易为可选操作，可直接发送。自动 Gas Limit 由钱包估算，最终以钱包确认内容为准。</p>
        {sent.map((record) => <TransactionReceipt key={record.chainId + ":" + record.hash} record={record} />)}
      </div>}
    </div>
  );
}
