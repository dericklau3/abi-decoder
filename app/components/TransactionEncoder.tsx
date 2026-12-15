"use client";

import { useEffect, useMemo, useState } from "react";
import { encodeManualTransactionData, parseManualFunctionSignature, type ManualEncodeParam } from "./transaction-encoder-utils";
import { isIntegerParamType, type IntegerUnit } from "./contract-interaction-utils";
import ToolIcon from "./ToolIcon";
import EncoderTransaction from "./EncoderTransaction";

type ParamRow = ManualEncodeParam & { id: number; customType?: boolean };
const parameterTypeGroups = [
  { label: "基础类型", types: ["address", "bool", "string", "bytes", "bytes32"] },
  { label: "整数", types: ["uint256", "uint128", "uint64", "uint32", "uint8", "int256", "int128", "int64", "int32", "int8"] },
  { label: "数组", types: ["address[]", "uint256[]", "bytes32[]", "bytes[]", "string[]", "bool[]"] },
];
const commonParameterTypes = parameterTypeGroups.flatMap((group) => group.types);
const createRow = (id: number): ParamRow => ({ id, type: "uint256", value: "", unit: "wei" });
const isInteger = (type: string) => { try { return isIntegerParamType(type); } catch { return false; } };

export default function TransactionEncoder() {
  const [mode, setMode] = useState<"signature" | "manual">("signature");
  const [functionSignature, setFunctionSignature] = useState("");
  const [selector, setSelector] = useState("");
  const [params, setParams] = useState<ParamRow[]>([createRow(1)]);
  const [nextId, setNextId] = useState(2);
  const [outputTab, setOutputTab] = useState<"data" | "payload">("data");
  const [mobileView, setMobileView] = useState("edit");
  const [feedback, setFeedback] = useState("");
  const [attempted, setAttempted] = useState(false);
  const activeSignature = mode === "signature" ? functionSignature : "";
  const hasSignature = Boolean(activeSignature.trim());
  const signatureState = useMemo(() => {
    try { return { info: parseManualFunctionSignature(activeSignature), error: "" }; }
    catch (error) { return { info: { selector: "", params: [] }, error: (error as Error).message }; }
  }, [activeSignature]);
  const displayedSelector = signatureState.info.selector || selector;
  const pendingValues = params.some((param) => param.type.trim() && !param.value.trim());
  const encodingState = useMemo(() => {
    if (signatureState.error) return { encoded: null, error: signatureState.error };
    if (pendingValues) return { encoded: null, error: "" };
    if (!hasSignature && !selector.trim() && params.length === 1 && params[0].value === "") return { encoded: null, error: "" };
    try {
      return { encoded: encodeManualTransactionData({ functionSignature: activeSignature, selector, params: params.filter((param) => param.type.trim()) }), error: "" };
    } catch (error) { return { encoded: null, error: `编码失败：${(error as Error).message}` }; }
  }, [activeSignature, hasSignature, params, pendingValues, selector, signatureState.error]);
  const { encoded } = encodingState;
  const error = encodingState.error || (attempted && pendingValues ? "请填写所有参数值。" : "");
  const output = encoded?.[outputTab] ?? "";
  const outputLines = useMemo(() => {
    if (!encoded) return "";
    const words = encoded.payload.slice(2).match(/.{1,64}/g) ?? [];
    return outputTab === "data" && encoded.selector ? [encoded.selector, ...words].join("\n") : `0x${words.join("\n")}`;
  }, [encoded, outputTab]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 2500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  function updateSignature(value: string) {
    setFunctionSignature(value);
    setFeedback("");
    setAttempted(false);
    if (!value.trim()) return;
    try {
      const parsed = parseManualFunctionSignature(value);
      setParams((previous) => parsed.params.map((param, index) => ({ id: index + 1, type: param.type, value: previous[index]?.type === param.type ? previous[index].value : "", unit: previous[index]?.unit ?? "wei" })));
      setNextId(parsed.params.length + 1);
    } catch { /* Keep parameter input while a signature is being edited. */ }
  }

  function updateParam(id: number, patch: Partial<Omit<ParamRow, "id">>) {
    setParams((previous) => previous.map((param) => param.id === id ? { ...param, ...patch } : param));
    setFeedback("");
  }

  function loadExample() {
    setMode("signature");
    setFunctionSignature("transfer(address,uint256)");
    setSelector("");
    setParams([{ id: 1, type: "address", value: "0x742d35Cc6634C0532925a3b844Bc454e4438f44e", unit: "wei" }, { id: 2, type: "uint256", value: "1", unit: "ether" }]);
    setNextId(3);
    setFeedback("");
    setAttempted(false);
  }

  function clear() {
    setFunctionSignature(""); setSelector(""); setParams([createRow(1)]); setNextId(2); setAttempted(false); setFeedback(""); setMobileView("edit");
  }

  async function copy() {
    if (!output) return;
    try { await navigator.clipboard.writeText(output); setFeedback(`${outputTab === "data" ? "Calldata" : "Payload"} 已复制`); }
    catch { setFeedback("复制失败，请手动复制"); }
  }

  function generate() {
    setAttempted(true);
    if (encoded) setMobileView("result");
    else requestAnimationFrame(() => document.getElementById("encoder-error")?.scrollIntoView({ block: "nearest" }));
  }

  return (
    <div className="tool-page">
      <div className="tool-heading"><span>Chainbox</span><h1>编码</h1><p>填写函数签名与参数，生成 Calldata 或参数 Payload，并直接发起交易。</p></div>
      <div onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); generate(); } }}>
        <div className="encoder-mobile-tabs segmented-tabs" role="group" aria-label="编码视图">
          <button type="button" aria-pressed={mobileView === "edit"} onClick={() => setMobileView("edit")}>编辑</button>
          <button type="button" aria-pressed={mobileView === "result"} onClick={() => setMobileView("result")}>结果{encoded ? " · 已生成" : ""}</button>
        </div>
        {error && <div id="encoder-error" className="encoder-feedback error" role="alert">{error}</div>}
        {feedback && <div className="encoder-feedback" role="status">{feedback}</div>}
        <div className="encoder-layout" data-mobile-view={mobileView}>
          <div className="encoder-input">
            <div className="encoder-section">
              <div className="section-title"><h2><span className="step-number">01</span>函数定义</h2><button className="text-button" type="button" onClick={loadExample}>加载示例 <ToolIcon name="arrow" size={13} /></button></div>
              <div className="segmented-tabs" role="group" aria-label="函数输入方式">
                <button type="button" aria-pressed={mode === "signature"} onClick={() => { setMode("signature"); setSelector(""); }}>函数签名</button>
                <button type="button" aria-pressed={mode === "manual"} onClick={() => { setSelector(displayedSelector); setMode("manual"); }}>自定义 Selector</button>
              </div>
              {mode === "signature" ? <><label className="encoder-label" htmlFor="encoder-signature">函数签名</label><input className="encoder-field" id="encoder-signature" value={functionSignature} onChange={(event) => updateSignature(event.target.value)} placeholder="transfer(address,uint256)" spellCheck={false} /><div className="selector-info"><span>Selector</span>{signatureState.info.selector ? <><code>{signatureState.info.selector}</code><span className="selector-status"><ToolIcon name="check" size={12} />已识别</span></> : <span>填写签名后自动计算</span>}</div></> : <><label className="encoder-label" htmlFor="encoder-selector">Selector（可选）</label><input id="encoder-selector" className="encoder-field" value={selector} onChange={(event) => setSelector(event.target.value)} placeholder="0xa9059cbb" spellCheck={false} /><p className="encoder-hint">留空时仅编码参数；填写后生成完整 Calldata。</p></>}
            </div>
            <div className="encoder-section">
              <div className="section-title"><h2><span className="step-number">02</span>参数 <span className="parameter-index">{params.length}</span></h2><button type="button" className="text-button" disabled={hasSignature} onClick={() => { setParams((previous) => [...previous, createRow(nextId)]); setNextId((previous) => previous + 1); }}><ToolIcon name="plus" size={14} />添加参数</button></div>
              <div className="parameter-list">
                {params.map((param, index) => <div key={param.id} className="parameter-card">
                  <div className="parameter-card-top"><span className="parameter-index">#{index}</span><label htmlFor={`encoder-value-${param.id}`}>参数值</label><select
                      className="encoder-field parameter-type"
                      aria-label={`参数 ${index} 类型`}
                      value={param.customType || !commonParameterTypes.includes(param.type) ? "custom" : param.type}
                      disabled={hasSignature}
                      onChange={(event) => {
                        const type = event.target.value;
                        updateParam(param.id, type === "custom" ? { type: "(address,uint256)", value: "", customType: true } : { type, customType: false });
                      }}
                    >
                      {parameterTypeGroups.map((group) => <optgroup key={group.label} label={group.label}>
                        {group.types.map((type) => <option key={type} value={type}>{type}</option>)}
                      </optgroup>)}
                      <option value="custom">自定义类型…</option>
                    </select><button type="button" className="icon-button" aria-label={`删除参数 ${index}`} disabled={hasSignature} onClick={() => setParams((previous) => previous.filter(({ id }) => id !== param.id))}><ToolIcon name="trash" size={14} /></button></div>
                  {(param.customType || !commonParameterTypes.includes(param.type)) && <input
                    className="encoder-field mb-3"
                    aria-label={`参数 ${index} 自定义类型`}
                    value={param.type}
                    disabled={hasSignature}
                    onChange={(event) => updateParam(param.id, { type: event.target.value })}
                    placeholder="结构体示例：(address,uint256)"
                    spellCheck={false}
                  />}
                  <div className="parameter-value-row"><textarea id={`encoder-value-${param.id}`} className="encoder-field" value={param.value} onChange={(event) => updateParam(param.id, { value: event.target.value })} placeholder={param.type === "address" ? "0x…" : param.type.startsWith("(") ? '例如 ["0x0000000000000000000000000000000000000001", "100"]' : param.type.includes("[") ? 'JSON，例如 ["1", "2"]' : "输入参数值"} spellCheck={false} />{isInteger(param.type) && <select className="encoder-field parameter-unit" aria-label={`参数 ${index} 单位`} value={param.unit ?? "wei"} onChange={(event) => updateParam(param.id, { unit: event.target.value as IntegerUnit })}>{["wei", "gwei", "ether"].map((unit) => <option key={unit}>{unit}</option>)}</select>}</div>
                </div>)}
                {params.length === 0 && <p className="encoder-hint">当前无参数。无参函数可直接生成编码。</p>}
              </div>
              <p className="encoder-hint">数组与 tuple 使用 JSON 格式。整数可选择 wei、gwei 或 ether。</p>
            </div>
            <div className="encoder-actions"><button type="button" className="primary-button" onClick={generate}>生成编码<ToolIcon name="arrow" size={16} /></button><kbd>⌘ ↵</kbd><button type="button" className="text-button" onClick={clear}>清空</button></div>
          </div>
          <section className="encoder-output" aria-label="编码结果">
            <div className="section-title"><h2>编码结果</h2><span className={`result-status ${encoded ? "" : "is-empty"}`}><span className="status-dot" />{encoded ? "已生成" : "等待输入"}</span></div>
            <div className="segmented-tabs" role="group" aria-label="输出格式"><button type="button" aria-pressed={outputTab === "data"} onClick={() => setOutputTab("data")}>Calldata</button><button type="button" aria-pressed={outputTab === "payload"} onClick={() => setOutputTab("payload")}>参数 Payload</button></div>
            <div className="output-code">{encoded ? <pre aria-label="编码内容">{outputLines}</pre> : <div className="code-empty"><ToolIcon name="code" size={32} /><p>编码结果会显示在这里</p><small>填写左侧参数，或加载一个示例<br />开始生成 Calldata</small></div>}</div>
            <div className="result-actions"><button type="button" className="primary-button" disabled={!encoded} onClick={copy}><ToolIcon name="copy" size={14} />复制 {outputTab === "data" ? "Calldata" : "Payload"}</button></div>
            <dl className="result-meta"><div><dt>函数</dt><dd>{activeSignature || "—"}</dd></div><div><dt>Selector</dt><dd>{encoded?.selector || "—"}</dd></div><div><dt>数据长度</dt><dd>{encoded ? `${(output.length - 2) / 2} bytes` : "—"}</dd></div><div><dt>参数数量</dt><dd>{params.filter((param) => param.type.trim()).length}</dd></div></dl>
            <div className="local-note"><ToolIcon name="check" size={13} />编码在本地完成，无需连接钱包</div>
            <EncoderTransaction calldata={encoded?.selector ? encoded.data : ""} />
          </section>
        </div>
      </div>
    </div>
  );
}
