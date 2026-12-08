"use client";

import { useRef, useState } from "react";
import { parseAbiFile } from "./abi-import-utils";
import type { SavedAbi } from "./abi-manager-utils";
import ToolIcon from "./ToolIcon";

export default function AbiFileImport({ onImport }: { onImport: (item: SavedAbi) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const importing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function importFile(file: File) {
    if (importing.current) return;
    importing.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const item = parseAbiFile(await file.text(), file.name);
      onImport(item);
      setMessage(`已导入 ${item.name}，已保存并选中。`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ABI 导入失败，请重试。");
    } finally {
      importing.current = false;
      setBusy(false);
    }
  }

  return <div className="mt-4">
    <div
      className={`abi-dropzone ${dragging ? "is-dragging" : ""}`}
      aria-busy={busy}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) void importFile(file);
      }}
    >
      <div className="abi-dropzone-icon"><ToolIcon name="file" size={22} /></div>
      <div className="abi-dropzone-copy"><p>{busy ? "正在导入 ABI…" : "拖拽 ABI 文件到这里"}</p><small>支持 ABI JSON、Foundry / Hardhat 编译产物，导入后保存并选中，同名文件更新已有 ABI。</small></div>
      <input ref={input} type="file" accept=".json,.abi,application/json" className="sr-only" tabIndex={-1} aria-label="导入 ABI 文件" disabled={busy} onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void importFile(file);
      }} />
      <button type="button" className="cb-button" disabled={busy} onClick={() => input.current?.click()}>选择文件</button>
    </div>
    {message && <p role="status" className="mt-3 text-xs text-emerald-700">{message}</p>}
    {error && <p role="alert" className="mt-3 text-xs text-rose-600">{error}</p>}
  </div>;
}
