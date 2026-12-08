import { Fragment } from "ethers";
import type { SavedAbi } from "./abi-manager-utils";

export function parseAbiFile(content: string, fileName: string): SavedAbi {
  let value: unknown = content;
  try {
    for (let depth = 0; depth < 5; depth += 1) {
      if (typeof value === "string") {
        value = JSON.parse(value);
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        const record = value as Record<string, unknown>;
        if ("abi" in record) value = record.abi;
        else if ("result" in record) value = record.result;
        else break;
      } else break;
    }
  } catch {
    throw new Error("文件不是有效的 JSON，请选择 ABI JSON 或合约编译产物。");
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("文件中没有找到非空 ABI 数组，支持 ABI JSON 和包含 abi 字段的编译产物。");
  }
  try {
    for (const fragment of value) Fragment.from(fragment);
  } catch {
    throw new Error("文件包含无效的 ABI 条目，请检查文件内容。");
  }
  return {
    name: fileName.trim().replace(/\.(json|abi)$/i, "").trim() || "导入的 ABI",
    abi: JSON.stringify(value, null, 2),
  };
}
