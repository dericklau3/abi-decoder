import { Interface, type InterfaceAbi } from "ethers";

export function decodeTransactionInput({ abi, data }: {
  abi: InterfaceAbi;
  data: string;
}) {
  const trimmed = data.replace(/\s+/g, "");
  const hex = trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
  if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(hex)) {
    throw new Error("请输入有效的十六进制数据，每个字节需包含两位字符。");
  }
  const iface = new Interface(abi);
  if (hex.length < 10) throw new Error("完整 Calldata 至少需要 4 字节的函数 Selector。");
  if ((hex.length - 2) % 64 === 0) {
    throw new Error("数据可能缺少 4 字节函数 Selector，请粘贴完整 Calldata（Selector + 参数编码）。");
  }
  const decoded = iface.parseTransaction({ data: hex });
  if (!decoded) {
    throw new Error(`当前 ABI 中找不到 Selector ${hex.slice(0, 10)} 对应的函数，请检查 ABI 或使用无 ABI 解码。`);
  }
  return { fragment: decoded.fragment, args: decoded.args };
}
