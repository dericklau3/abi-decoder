import { Interface, type InterfaceAbi, type ParamType } from "ethers";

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

/** Display decoded ABI values without losing tuple component names or integer precision. */
export function formatTransactionParams(
  inputs: readonly ParamType[],
  args: readonly unknown[],
): string {
  const indent = (depth: number) => "  ".repeat(depth);

  function group(open: string, close: string, rows: string[], depth: number): string {
    return rows.length
      ? open + "\n" + rows.map((row) => indent(depth + 1) + row).join(",\n") + "\n" + indent(depth) + close
      : open + close;
  }

  function formatValue(param: ParamType, value: unknown, depth: number): string {
    if (param.isArray() && Array.isArray(value)) {
      const child = param.arrayChildren;
      return group("[", "]", value.map((item) => formatValue(child, item, depth + 1)), depth);
    }
    if (param.isTuple() && Array.isArray(value)) {
      return group("(", ")", param.components.map((component, index) =>
        formatField(component, value[index], depth + 1, index)), depth);
    }
    if (typeof value === "string") {
      return param.type === "string" ? JSON.stringify(value) : value;
    }
    return String(value);
  }

  function formatField(param: ParamType, value: unknown, depth: number, index: number): string {
    // ethers exposes canonical tuple syntax as type for some human-readable ABIs.
    // Use tuple + array dimensions instead of repeating every component in the label.
    const type = displayType(param);
    return type + " " + (param.name || `arg${index + 1}`) + ": " + formatValue(param, value, depth);
  }

  function displayType(param: ParamType): string {
    if (param.isArray()) {
      return displayType(param.arrayChildren) + "[" + (param.arrayLength === -1 ? "" : param.arrayLength) + "]";
    }
    return param.isTuple() ? "tuple" : param.type;
  }

  const single = inputs[0];
  if (inputs.length === 1 && single.isTuple() && !single.name) {
    return formatValue(single, args[0], 0);
  }
  return group("(", ")", inputs.map((param, index) => formatField(param, args[index], 1, index)), 0);
}
