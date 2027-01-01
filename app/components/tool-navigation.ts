export const tools = [
  { id: "codec", name: "编码 / 解码", href: "/", aliases: ["/transaction-encoder"], icon: "code", group: "常用", description: "Calldata、事件与部署参数的编码和解码" },
  { id: "abi", name: "ABI", href: "/abi-manager", aliases: ["/abi-selectors"], icon: "file", group: "常用", description: "管理 ABI，查看函数、事件与自定义错误" },
  { id: "cancel-transaction", name: "取消交易", href: "/cancel-transaction", aliases: ["/mempool"], icon: "close", group: "链上", description: "手动指定 Nonce 与费用取消未确认交易" },
  { id: "contract", name: "合约交互", href: "/contract-interaction", aliases: [], icon: "cube", group: "链上", description: "连接合约，读取状态或调用写入方法" },
  { id: "swap", name: "Swap", href: "/swap", aliases: [], icon: "exchange", group: "链上", description: "通过 V2 Router 兑换代币" },
  { id: "inspect", name: "代理与存储", href: "/proxy-lookup", aliases: ["/storage-layout"], icon: "layers", group: "链上", description: "追踪代理实现，读取合约存储" },
  { id: "batch", name: "批量操作", href: "/batch", aliases: [], icon: "grid", group: "链上", description: "批量转账、查询余额与调用合约" },
  { id: "relationship", name: "钱包关系", href: "/relationship", aliases: [], icon: "network", group: "链上", description: "管理测试钱包，编辑与执行钱包关系" },
  { id: "convert", name: "转换与计算", href: "/address", aliases: ["/contract-address"], icon: "swap", group: "实用", description: "转换地址与数据格式，计算合约部署地址" },
  { id: "json", name: "JSON", href: "/json-formatter", aliases: [], icon: "braces", group: "实用", description: "格式化、校验和浏览 JSON 数据" },
  { id: "time", name: "时间", href: "/time", aliases: [], icon: "clock", group: "实用", description: "时间戳、时区、倒计时与区块时间换算" },
  { id: "rpc", name: "RPC 检查", href: "/rpc-check", aliases: [], icon: "signal", group: "实用", description: "检查 RPC 连接、链信息与日志查询能力" },
] as const;

export function getToolForPath(pathname: string) {
  const path = pathname.replace(/\/+$/, "") || "/";
  return tools.find((tool) => tool.href === path || (tool.aliases as readonly string[]).includes(path));
}
