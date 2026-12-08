"use client";

import ToolWorkspace from "./ToolWorkspace";
import BatchBalanceChecker from "./BatchBalanceChecker";
import BatchContractCaller from "./BatchContractCaller";
import BatchTransfer from "./BatchTransfer";

export default function BatchOperations() {
  return <ToolWorkspace title="批量操作" description="集中处理多地址转账、余额查询与合约调用。" defaultTab="transfer" tabs={[
    { id: "transfer", label: "批量转账", icon: "swap", content: <BatchTransfer /> },
    { id: "balance", label: "查余额", icon: "wallet", content: <BatchBalanceChecker /> },
    { id: "call", label: "调用合约", icon: "cube", content: <BatchContractCaller /> },
  ]} />;
}
