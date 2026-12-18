"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useWallet } from "./wallet/WalletProvider";
import ToolWorkspace from "./ToolWorkspace";

const loading = () => <div className="workspace-loading" role="status">正在准备工具…</div>;
const TransactionEncoder = dynamic(() => import("./TransactionEncoder"), { loading });
const TransactionDecoder = dynamic(() => import("./TransactionDecoder"), { loading });
const AbiManager = dynamic(() => import("./AbiManager"), { loading });
const AbiSelectorMap = dynamic(() => import("./AbiSelectorMap"), { loading });
const ProxyLookup = dynamic(() => import("./ProxyLookup"), { loading });
const StorageLayout = dynamic(() => import("./StorageLayout"), { loading });
const AddressConverter = dynamic(() => import("./AddressConverter"), { loading });
const ContractAddressCalculator = dynamic(() => import("./ContractAddressCalculator"), { loading });

export function CodecWorkspace({ defaultTab = "decode" }: { defaultTab?: string }) {
  return <ToolWorkspace title="编码 / 解码" description="从参数到 Calldata，也从链上数据回到可读信息。" defaultTab={defaultTab} tabs={[
    { id: "encode", label: "编码", icon: "code", content: <TransactionEncoder /> },
    { id: "decode", label: "解码", icon: "braces", content: <TransactionDecoder /> },
  ]} />;
}

export function AbiWorkspace({ defaultTab = "manage" }: { defaultTab?: string }) {
  return <ToolWorkspace title="ABI" description="一处管理 ABI，随时查阅函数、事件与自定义错误。" defaultTab={defaultTab} tabs={[
    { id: "manage", label: "管理", icon: "file", content: <AbiManager /> },
    { id: "selectors", label: "Selector / Topic", icon: "code", content: <AbiSelectorMap /> },
  ]} />;
}

export function InspectWorkspace({ defaultTab = "proxy" }: { defaultTab?: string }) {
  const { chainId } = useWallet();
  const [layoutInput, setLayoutInput] = useState("");
  const [address, setAddress] = useState("");
  const connection = { address, setAddress };
  return <ToolWorkspace title="代理与存储" description="追踪代理实现，按 Storage Layout 读取合约状态。" defaultTab={defaultTab} tabs={[
    { id: "proxy", label: "代理解析", icon: "layers", content: <ProxyLookup key={chainId} connection={connection} /> },
    { id: "storage", label: "Storage Layout", icon: "grid", content: <StorageLayout key={chainId} connection={connection} layoutInput={layoutInput} setLayoutInput={setLayoutInput} /> },
  ]} />;
}

export function ConvertWorkspace({ defaultTab = "convert" }: { defaultTab?: string }) {
  return <ToolWorkspace title="转换与计算" description="处理常见的数据格式转换，或根据部署者与 nonce 计算合约地址。" defaultTab={defaultTab} tabs={[
    { id: "convert", label: "数据转换", icon: "swap", content: <AddressConverter /> },
    { id: "calculate", label: "合约地址计算", icon: "cube", content: <ContractAddressCalculator /> },
  ]} />;
}
