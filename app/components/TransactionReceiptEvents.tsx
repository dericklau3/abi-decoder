"use client";

import { useRef, useState } from "react";
import type { BrowserProvider } from "ethers";
import type { SavedAbi } from "./abi-manager-utils";
import { decodeReceiptLogs, fetchEventReceipt, type ReceiptLike } from "./receipt-event-utils";
import { useWallet } from "./wallet/WalletProvider";

type Query = {
  provider: BrowserProvider;
  chainId: number;
  hash: string;
  loading: boolean;
  error?: string;
  receipt?: ReceiptLike;
};

export default function TransactionReceiptEvents({ savedAbis, selectedAbi }: {
  savedAbis: SavedAbi[];
  selectedAbi?: SavedAbi;
}) {
  const { provider, chainId, networkName, openWalletModal, account } = useWallet();
  const [hash, setHash] = useState("");
  const [query, setQuery] = useState<Query | null>(null);
  const request = useRef(0);
  const current = query?.provider === provider && query?.chainId === chainId && query?.hash === hash.trim() ? query : null;
  const receipt = current?.receipt;
  // The selected ABI is preferred for labels when several definitions share a layout.
  const ordered = selectedAbi ? [selectedAbi, ...savedAbis.filter((item) => item !== selectedAbi)] : savedAbis;
  const decoded = receipt ? decodeReceiptLogs(receipt.logs, ordered) : null;
  const matchedCount = decoded?.logs.filter((log) => log.status === "decoded").length ?? 0;
  const ambiguousCount = decoded?.logs.filter((log) => log.status === "ambiguous").length ?? 0;

  const lookup = async () => {
    if (!provider || chainId === null) return;
    const id = ++request.current;
    const pending = { provider, chainId, hash: hash.trim(), loading: true };
    setQuery(pending);
    try {
      const receipt = await fetchEventReceipt(provider, chainId, pending.hash);
      if (id === request.current) setQuery({ ...pending, loading: false, receipt });
    } catch (error) {
      if (id === request.current) setQuery({ ...pending, loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
        <span>当前网络：{chainId === null ? "未连接钱包" : `${networkName || "Chain"} (Chain ID: ${chainId})`}</span>
        {!account && <button type="button" onClick={openWalletModal} className="font-medium text-emerald-700">连接钱包</button>}
      </div>
      <div>
        <label htmlFor="receipt-event-hash" className="mb-2 block text-sm font-medium text-slate-700">TxHash</label>
        <input id="receipt-event-hash" type="text" spellCheck={false} value={hash}
          onChange={(event) => { request.current += 1; setHash(event.target.value); setQuery(null); }}
          placeholder="请输入交易哈希 (0x...)"
          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-700" />
      </div>
      <p className="text-xs text-slate-500">使用钱包当前网络读取交易回执，按日志顺序匹配全部已保存 ABI。无需选择单个 ABI，不会发送交易或请求签名。</p>
      <button type="button" disabled={!provider || chainId === null || !hash.trim() || current?.loading}
        onClick={lookup} className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
        {current?.loading ? "正在读取交易回执…" : "解析交易事件"}
      </button>
      {current?.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{current.error}</p>}
      {receipt && decoded && (
        <div className="space-y-4 border-t border-slate-200 pt-4">
          <h3 className="text-base font-semibold text-slate-900">交易事件解析结果</h3>
          <div className="flex flex-wrap gap-3 text-sm text-slate-600">
            <span>区块：{receipt.blockNumber}</span>
            <span>交易：{receipt.status === 1 ? "成功" : receipt.status === 0 ? "失败" : "状态未知"}</span>
            <span>全部 {decoded.logs.length} 条</span>
            <span>已解析 {matchedCount} 条</span>
            <span>歧义 {ambiguousCount} 条</span>
            <span>未解析 {decoded.logs.length - matchedCount - ambiguousCount} 条</span>
          </div>
          {decoded.invalidAbiNames.length > 0 && <p className="text-xs text-amber-700">已跳过无效 ABI：{decoded.invalidAbiNames.join("、")}</p>}
          {decoded.logs.length === 0 && <p className="text-sm text-slate-500">该交易回执没有事件日志。</p>}
          {decoded.logs.map((log, index) => (
            <article key={`${log.index}-${index}`} className="space-y-3 rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-semibold text-slate-900">Log #{log.index} · {log.status === "decoded" ? log.matches[0].name : log.status === "ambiguous" ? "存在多个候选事件" : log.status === "invalid" ? "匹配 Topic0 但解码失败" : "未匹配 ABI"}</h4>
                <span className={`text-xs ${log.status === "decoded" ? "text-emerald-700" : "text-amber-700"}`}>{log.status === "decoded" ? "已解析" : log.status === "ambiguous" ? "需确认" : "未解析"}</span>
              </div>
              <p className="break-all font-mono text-xs text-slate-600">合约：{log.address}</p>
              <p className="break-all font-mono text-xs text-slate-600">Topic0：{log.topics[0] ?? "无"}</p>
              {log.matches.map((match, matchIndex) => (
                <div key={matchIndex} className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
                  <p className="break-all font-medium text-slate-800">{match.signature}</p>
                  <p className="text-xs text-slate-600">匹配 ABI：{match.abiNames.join("、")}</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs text-slate-700">
                      <thead><tr className="border-b border-slate-200"><th className="p-2">参数</th><th className="p-2">类型</th><th className="p-2">值</th></tr></thead>
                      <tbody>{match.args.map((arg, argIndex) => (
                        <tr key={argIndex} className="border-b border-slate-100 align-top">
                          <td className="p-2">{arg.name}</td><td className="p-2">{arg.type}{arg.indexed ? " (indexed)" : ""}</td>
                          <td className="min-w-32 break-all p-2 font-mono">{typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                </div>
              ))}
              <details open={log.matches.length === 0 ? true : undefined} className="text-xs text-slate-600">
                <summary className="cursor-pointer">原始 Topics / Data</summary>
                <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-slate-50 p-3">{JSON.stringify({ topics: log.topics, data: log.data }, null, 2)}</pre>
              </details>
            </article>
          ))}
          <p className="text-xs text-slate-500">Topic0 和编码布局只能确定候选事件，不能证明合约身份。参数保持原始链上单位；匿名事件无法按 Topic0 匹配。</p>
        </div>
      )}
    </div>
  );
}
