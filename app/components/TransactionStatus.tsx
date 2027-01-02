"use client";

import { useState } from "react";
import { confirmTransaction, type SubmittedTx, type TxResult } from "./transaction-confirmation";

type Check = TxResult & { retry?: () => void };

export function useTransactionChecks() {
  const [checks, setChecks] = useState<Record<string, Check | undefined>>({});

  function clear(key: string) {
    setChecks(prev => ({ ...prev, [key]: undefined }));
  }

  async function track(
    key: string,
    tx: SubmittedTx,
    label: string,
    success: string,
    onConfirmed?: () => void,
  ) {
    const waiting: Check = {
      kind: "waiting", hash: tx.hash, message: label + "已提交，等待链上确认…",
    };
    setChecks(prev => ({ ...prev, [key]: waiting }));
    const result = await confirmTransaction(tx, label, success);
    // 重新查询只等待同一笔交易，绝不再次调用钱包发送。
    const retry = result.kind === "unknown"
      ? () => { void track(key, tx, label, success, onConfirmed); }
      : undefined;
    setChecks(prev => prev[key] === waiting
      ? { ...prev, [key]: { ...result, retry } }
      : prev);
    if (result.kind === "success") onConfirmed?.();
    return result;
  }

  return { checks, clear, track };
}

export function TransactionStatus({ check }: { check?: Check }) {
  if (!check) return null;
  const tone = check.kind === "success" ? "bg-emerald-50 text-emerald-800"
    : check.kind === "failed" ? "bg-rose-50 text-rose-800"
    : check.kind === "waiting" ? "bg-slate-50 text-slate-700"
    : "bg-amber-50 text-amber-800";
  return (
    <div role="status" className={`mt-3 break-all rounded-xl px-3 py-2 text-sm ${tone}`}>
      {check.message}
      {check.retry && (
        <button type="button" className="ml-2 font-semibold underline" onClick={check.retry}>
          重新查询
        </button>
      )}
    </div>
  );
}
