type Receipt = { status: number | null; hash: string; blockNumber: number };
export type SubmittedTx = {
  hash: string;
  wait: (confirmations: number, timeout: number) => Promise<Receipt | null>;
};

export type TxResult = {
  kind: "waiting" | "success" | "failed" | "unknown" | "replaced";
  message: string;
  hash: string;
};

export async function confirmTransaction(
  tx: SubmittedTx,
  label: string,
  success: string,
): Promise<TxResult> {
  const unknown: TxResult = {
    kind: "unknown", hash: tx.hash,
    message: label + "已提交，暂未确认。请重新查询，避免重复发送。",
  };
  function classify(receipt: Receipt | null, accelerated = false): TxResult {
    if (!receipt || (receipt.status !== 0 && receipt.status !== 1)) return unknown;
    const prefix = accelerated ? "加速交易 · " : "";
    return {
      hash: receipt.hash || tx.hash,
      kind: receipt.status === 1 ? "success" : "failed",
      message: prefix + (receipt.status === 1 ? success : label + "失败，链上执行已回滚") +
        " · 区块 #" + receipt.blockNumber,
    };
  }
  try {
    return classify(await tx.wait(1, 120_000));
  } catch (error) {
    // ethers 在执行回滚或同一 nonce 被替换时抛错，回执仍可能可用。
    const e = error as {
      code?: string; reason?: string; cancelled?: boolean; receipt?: Receipt;
    } | null;
    if (e?.code === "TRANSACTION_REPLACED") {
      if (e.reason === "repriced" && !e.cancelled) {
        return classify(e.receipt ?? null, true);
      }
      return {
        kind: "replaced", hash: tx.hash,
        message: label + (e.reason === "cancelled" ? "已取消" : "已被另一笔交易替换") +
          (e.receipt?.hash ? " · 替代交易 " + e.receipt.hash : ""),
      };
    }
    if (e?.code === "CALL_EXCEPTION" && e.receipt?.status === 0) {
      return classify(e.receipt);
    }
    return unknown;
  }
}
