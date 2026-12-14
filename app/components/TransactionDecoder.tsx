"use client";

import { useState, useEffect, useCallback } from 'react';
import { Interface, type ParamType } from 'ethers';
import { decodeDeployData } from 'viem';
import { decodeTransactionInput, formatTransactionParams } from './transaction-decoder-utils';
import TransactionReceiptEvents from './TransactionReceiptEvents';
import { loadSavedAbis, type SavedAbi } from './abi-manager-utils';
import { roughDecodeCalldata, type RoughDecodedCallData } from './transaction-rough-decoder-utils';

type RoughCandidateKind = 'address' | 'uint256' | 'raw';
type DecodedParam = {
  name: string;
  type: string;
  value: unknown;
};
type DecodedNamedResult = {
  name: string;
  signature: string;
  args: Array<DecodedParam>;
};
type DecodedTransactionResult = {
  name: string;
  signature: string;
  args: string;
};
type DecodedConstructorResult = {
  signature: string;
  args: Array<DecodedParam>;
};

const CURRENT_ABI_KEY = 'currentAbi';

const normalizeHex = (value: string) => {
  const trimmed = value.replace(/\s+/g, '');
  if (!trimmed) {
    return '0x';
  }
  return trimmed.startsWith('0x') ? trimmed : `0x${trimmed}`;
};

const processArgs = (args: unknown): unknown => {
  if (Array.isArray(args)) {
    return args.map(processArgs);
  }
  if (typeof args === 'bigint') {
    return args.toString();
  }
  if (args && typeof args === 'object') {
    const processed: Record<string, unknown> = {};
    for (const key in args) {
      processed[key] = processArgs((args as Record<string, unknown>)[key]);
    }
    return processed;
  }
  return args;
};

const formatDecodedParams = (
  inputs: ReadonlyArray<ParamType>,
  args: ReadonlyArray<unknown> | unknown,
): Array<DecodedParam> => {
  const values = Array.isArray(args) ? args : [];

  return inputs.map((input, index) => ({
    name: input.name || `参数 ${index + 1}`,
    type: input.format(),
    value: processArgs(values[index]),
  }));
};

const formatRoughWordForJson = (word: RoughDecodedCallData['words'][number]) => ({
  word: word.index,
  address: word.address,
  uint256: word.uint256,
  raw: word.raw,
});

const TransactionDecoder = () => {
  // 保存的 ABI 列表，格式为 { name: string, abi: string }[]
  const [savedAbis, setSavedAbis] = useState<Array<SavedAbi>>([]);
  const [abi, setAbi] = useState('');
  const [selectedAbiIndex, setSelectedAbiIndex] = useState<number | null>(null);
  const [txData, setTxData] = useState('');
  const [decodedData, setDecodedData] = useState<DecodedTransactionResult | null>(null);
  const [error, setError] = useState('');
  const [constructorData, setConstructorData] = useState('');
  const [bytecode, setBytecode] = useState('');
  const [decodedConstructor, setDecodedConstructor] = useState<DecodedConstructorResult | null>(null);
  const [eventMode, setEventMode] = useState<'manual' | 'hash'>('manual');
  const [eventTopics, setEventTopics] = useState('');
  const [eventData, setEventData] = useState('');
  const [decodedEvent, setDecodedEvent] = useState<DecodedNamedResult | null>(null);
  const [roughData, setRoughData] = useState('');
  const [decodedRoughData, setDecodedRoughData] = useState<RoughDecodedCallData | null>(null);
  const [roughCandidateSelection, setRoughCandidateSelection] = useState<Record<number, RoughCandidateKind>>({});
  const [roughAutoDecode, setRoughAutoDecode] = useState(false);
  const [activePanel, setActivePanel] = useState<'tx' | 'event' | 'constructor' | 'rough'>('tx');

  // 添加 useEffect 来处理客户端数据加载
  useEffect(() => {
    // 在客户端加载保存的数据
    const savedAbiList = loadSavedAbis(localStorage);
    const currentAbi = localStorage.getItem(CURRENT_ABI_KEY) || '';

    setSavedAbis(savedAbiList);
    setAbi(currentAbi);
    if (currentAbi) {
      const idx = savedAbiList.findIndex((item) => item.abi === currentAbi);
      setSelectedAbiIndex(idx >= 0 ? idx : null);
    }
  }, []);

  const selectDecodePanel = (panel: typeof activePanel) => {
    setActivePanel(panel);
    setError('');
  };

  const handleSelectAbi = (indexValue: string) => {
    setDecodedData(null);
    setError('');
    if (!indexValue) {
      setSelectedAbiIndex(null);
      setAbi('');
      localStorage.removeItem(CURRENT_ABI_KEY);
      return;
    }
    const index = Number(indexValue);
    const selected = savedAbis[index];
    if (!selected) {
      return;
    }
    setSelectedAbiIndex(index);
    setAbi(selected.abi);
    localStorage.setItem(CURRENT_ABI_KEY, selected.abi);
  };

  const decodeTransaction = () => {
    setError('');
    setDecodedData(null);
    try {
      if (!abi.trim()) {
        setError('请先选择 ABI');
        return;
      }
      const decoded = decodeTransactionInput({
        abi: JSON.parse(abi), data: txData,
      });
      setDecodedData({
        name: decoded.fragment.name,
        signature: decoded.fragment.format('full'),
        args: formatTransactionParams(decoded.fragment.inputs, decoded.args),
      });
    } catch (err) {
      setError('解析失败：' + (err as Error).message);
    }
  };

  const decodeConstructor = () => {
    setError('');
    setDecodedConstructor(null);
    try {
      if (!abi.trim()) {
        setError('请先选择 ABI');
        return;
      }
      const abiJson = JSON.parse(abi);
      // viem 需要 ABI 为对象数组
      if (!Array.isArray(abiJson)) {
        setError('ABI 格式错误，需为数组');
        return;
      }
      if (!bytecode || !bytecode.startsWith('0x')) {
        setError('请正确填写合约 bytecode (0x...)');
        return;
      }
      // 这里要求传入完整部署 data，并额外提供 creation bytecode 用于剥离 constructor 参数。
      const dataHex = normalizeHex(constructorData) as `0x${string}`;
      const decoded = decodeDeployData({ abi: abiJson, data: dataHex, bytecode: bytecode as `0x${string}` });
      const iface = new Interface(abiJson);
      setDecodedConstructor({
        signature: iface.deploy.format('full'),
        args: formatDecodedParams(iface.deploy.inputs, decoded.args ?? []),
      });
    } catch (err) {
      setError('Constructor 解析失败：' + (err as Error).message);
    }
  };

  const decodeEvent = () => {
    try {
      setError('');
      setDecodedEvent(null);
      if (!abi.trim()) {
        setError('请先选择 ABI');
        return;
      }
      const iface = new Interface(JSON.parse(abi));
      const topics = eventTopics
        .split(/[\n,]+/)
        .map((item) => item.trim())
        .filter(Boolean)
        .map(normalizeHex);
      if (topics.length === 0) {
        setError('请填写 event topics');
        return;
      }
      const dataHex = normalizeHex(eventData || '0x');
      const decoded = iface.parseLog({ topics, data: dataHex });
      if (!decoded) {
        setError('无法解析事件日志');
        return;
      }
      setDecodedEvent({
        name: decoded.name,
        signature: decoded.fragment.format('full'),
        args: formatDecodedParams(decoded.fragment.inputs, decoded.args),
      });
    } catch (err) {
      setError('事件解析失败：' + (err as Error).message);
    }
  };

  const applyRoughDecode = useCallback((value: string) => {
    setError('');
    setDecodedRoughData(null);
    try {
      const decoded = roughDecodeCalldata(value);
      setDecodedRoughData(decoded);
      setRoughCandidateSelection(
        Object.fromEntries(
          decoded.words.map((word) => [
            word.index,
            word.address ? 'address' : 'uint256',
          ])
        )
      );
    } catch (err) {
      setError('粗解码失败：' + (err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!roughAutoDecode || activePanel !== 'rough') {
      return;
    }

    applyRoughDecode(roughData);
  }, [activePanel, applyRoughDecode, roughAutoDecode, roughData]);

  const decodeRoughData = () => {
    setRoughAutoDecode(true);
    applyRoughDecode(roughData);
  };

  const handleRoughDataChange = (value: string) => {
    setRoughData(value);
    if (roughAutoDecode && activePanel === 'rough') {
      applyRoughDecode(value);
    }
  };

  const clearInputs = () => {
    setAbi('');
    setTxData('');
    setDecodedData(null);
    setConstructorData('');
    setBytecode('');
    setDecodedConstructor(null);
    setEventTopics('');
    setEventData('');
    setDecodedEvent(null);
    setRoughData('');
    setDecodedRoughData(null);
    setRoughCandidateSelection({});
    setRoughAutoDecode(false);
    setError('');
    setSelectedAbiIndex(null);
    localStorage.removeItem(CURRENT_ABI_KEY);
  };

  const getRoughCandidateOptions = (word: RoughDecodedCallData['words'][number]) => {
    const options: Array<{ kind: RoughCandidateKind; label: string; disabled?: boolean }> = [
      { kind: 'address', label: 'address', disabled: !word.address },
      { kind: 'uint256', label: 'uint256' },
      { kind: 'raw', label: 'raw' },
    ];
    return options;
  };

  const renderSelectedRoughCandidate = (word: RoughDecodedCallData['words'][number]) => {
    const selected = roughCandidateSelection[word.index] || (word.address ? 'address' : 'uint256');
    if (selected === 'address') {
      return word.address ? (
        <p className="break-all font-mono">{word.address}</p>
      ) : (
        <p className="text-slate-400">该 word 不像 address</p>
      );
    }
    if (selected === 'raw') {
      return <p className="break-all font-mono">{word.raw}</p>;
    }
    return <p className="break-all font-mono">{word.uint256}</p>;
  };

  return (
    <div className="tool-page">
      <div className="tool-heading">
        <span className="text-xs uppercase tracking-[0.35em] text-slate-500">
          Chainbox
        </span>
        <h1 className="text-3xl font-semibold text-slate-900 md:text-4xl">
          交易解析与 Constructor 解码
        </h1>
        <p className="max-w-2xl text-sm text-slate-600 md:text-base">
          将 ABI、调用数据与部署参数集中管理，快速解析交易输入与 constructor
          参数。
        </p>
      </div>

      <div className="fade-up-delay space-y-6">
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">选择已保存 ABI</h2>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-500">
              {savedAbis.length} 个
            </span>
          </div>
          {savedAbis.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-sm text-slate-500">
              暂无 ABI，请先前往 ABI 管理页面添加。
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-2 block text-sm font-medium text-slate-700">
                  ABI 列表
                </label>
                <select
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-slate-400 focus:outline-none"
                  value={selectedAbiIndex === null ? "" : String(selectedAbiIndex)}
                  onChange={(e) => handleSelectAbi(e.target.value)}
                >
                  <option value="">请选择 ABI</option>
                  {savedAbis.map((item, index) => (
                    <option key={`${item.name}-${index}`} value={index}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium text-slate-700">
                  当前 ABI
                </label>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  {selectedAbiIndex === null
                    ? "未选择"
                    : savedAbis[selectedAbiIndex]?.name}
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">解析面板</h2>
            <div className="flex flex-wrap gap-2">
                <button
                  className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                    activePanel === 'tx'
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                  }`}
                  onClick={() => selectDecodePanel('tx')}
                >
                  交易解析
                </button>
                <button
                  className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                    activePanel === 'event'
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                  }`}
                  onClick={() => selectDecodePanel('event')}
                >
                  事件解析
                </button>
                <button
                  className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                    activePanel === 'constructor'
                      ? 'bg-emerald-600 text-white'
                      : 'border border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                  }`}
                  onClick={() => selectDecodePanel('constructor')}
                >
                  Constructor
                </button>
                <button
                  className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                    activePanel === 'rough'
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                  }`}
                  onClick={() => selectDecodePanel('rough')}
                >
                  无 ABI 粗解码
                </button>
              </div>
            </div>

            {activePanel === 'tx' && (
              <div className="mt-6 space-y-6">
                <div>
                  <label htmlFor="transaction-data" className="mb-2 block text-sm font-medium text-slate-700">Calldata</label>
                  <textarea
                    id="transaction-data"
                    rows={3}
                    className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 shadow-sm focus:border-slate-400 focus:outline-none"
                    value={txData}
                    onChange={(e) => { setTxData(e.target.value); setDecodedData(null); setError(''); }}
                    onInput={(e) => { setTxData(e.currentTarget.value); setDecodedData(null); setError(''); }}
                    placeholder="请输入交易数据 (0x...)"
                    spellCheck={false}
                  />
                </div>
                <div className="flex flex-wrap gap-3">
                  <div>
                    <p className="text-xs text-slate-500">
                      粘贴包含函数 Selector 的完整 Calldata，根据 ABI 自动匹配函数并解析参数。
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-emerald-800"
                    onClick={decodeTransaction}
                  >
                    解析交易
                  </button>
                  <button
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 shadow-sm transition hover:border-slate-300 hover:text-slate-800"
                    onClick={clearInputs}
                  >
                    清除输入
                  </button>
                </div>
              </div>
            )}

            {activePanel === 'event' && (
              <div className="mt-6 space-y-4">
                <div className="flex flex-wrap gap-2">
                  {([['manual', 'Topics / Data'], ['hash', 'TxHash 自动解析']] as const).map(([mode, label]) => (
                    <button key={mode} type="button" aria-pressed={eventMode === mode}
                      onClick={() => { setEventMode(mode); setError(''); setDecodedEvent(null); }}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold ${eventMode === mode ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 text-slate-600'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {eventMode === 'hash' ? (
                  <TransactionReceiptEvents savedAbis={savedAbis} selectedAbi={selectedAbiIndex === null ? undefined : savedAbis[selectedAbiIndex]} />
                ) : (
                <>
                <div>
                  <label className="mb-2 block text-sm font-medium text-slate-700">Topics</label>
                  <textarea
                    className="h-24 w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-slate-400 focus:outline-none"
                    value={eventTopics}
                    onChange={(e) => setEventTopics(e.target.value)}
                    placeholder="按行或逗号分隔输入 topics (0x...)"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-slate-700">Data</label>
                  <textarea
                    className="h-24 w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-slate-400 focus:outline-none"
                    value={eventData}
                    onChange={(e) => setEventData(e.target.value)}
                    placeholder="请输入 event data (0x...)"
                  />
                </div>
                <button
                  className="w-fit rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500"
                  onClick={decodeEvent}
                >
                  解析事件
                </button>
                </>
                )}
              </div>
            )}

            {activePanel === 'constructor' && (
              <div className="mt-6 space-y-4">
                <div>
                  <label className="mb-2 block text-sm font-medium text-slate-700">
                    完整部署 data
                  </label>
                  <input
                    type="text"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-slate-400 focus:outline-none"
                    value={constructorData}
                    onChange={(e) => setConstructorData(e.target.value)}
                    placeholder="请输入部署交易的完整 data (creation bytecode + constructor args)"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-slate-700">合约 Creation Bytecode</label>
                  <input
                    type="text"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-slate-400 focus:outline-none"
                    value={bytecode}
                    onChange={(e) => setBytecode(e.target.value)}
                    placeholder="请输入与上方部署 data 对应的 creation bytecode"
                  />
                </div>
                <p className="text-xs text-slate-500">
                  该模式需要同时提供完整部署 data 与原始 creation bytecode，才能准确剥离 constructor 参数。
                </p>
                <button
                  className="w-fit rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-emerald-500"
                  onClick={decodeConstructor}
                >
                  解析 Constructor
                </button>
              </div>
            )}

            {activePanel === 'rough' && (
              <div className="mt-6 space-y-4">
                <div>
                  <label className="mb-2 block text-sm font-medium text-slate-700">data</label>
                  <textarea
                    className="h-32 w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 shadow-sm focus:border-slate-400 focus:outline-none"
                    value={roughData}
                    onChange={(e) => handleRoughDataChange(e.target.value)}
                    onInput={(e) => handleRoughDataChange(e.currentTarget.value)}
                    placeholder="请输入交易 data / calldata (0x...)"
                  />
                </div>
                <p className="text-xs text-slate-500">
                  不依赖 ABI，仅按 selector、32-byte word、address、uint256、动态偏移、address[] 等候选进行拆分。
                </p>
                <div className="flex flex-wrap gap-3">
                  <button
                    className="rounded-xl bg-cyan-700 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-cyan-600"
                    onClick={decodeRoughData}
                  >
                    粗解码
                  </button>
                  <button
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 shadow-sm transition hover:border-slate-300 hover:text-slate-800"
                    onClick={clearInputs}
                  >
                    清除输入
                  </button>
                </div>
              </div>
            )}
          </section>

          {error && (
            <div className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-700 shadow-sm">
              {error}
            </div>
          )}

          {activePanel === 'tx' && decodedData && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="text-base font-semibold text-slate-900">交易解析结果</h3>
              <div className="mt-4 space-y-2 text-sm text-slate-700">
                <p>函数名称: {decodedData.name}</p>
                <p>函数签名: {decodedData.signature}</p>
              </div>
              <div className="mt-4">
                <p className="text-sm font-medium text-slate-700">参数</p>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-700">
                  {decodedData.args}
                </pre>
              </div>
            </section>
          )}

          {activePanel === 'event' && eventMode === 'manual' && decodedEvent && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="text-base font-semibold text-slate-900">事件解析结果</h3>
              <div className="mt-4 space-y-2 text-sm text-slate-700">
                <p>事件名称: {decodedEvent.name}</p>
                <p>事件签名: {decodedEvent.signature}</p>
              </div>
              <pre className="mt-4 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                {JSON.stringify(decodedEvent.args, null, 2)}
              </pre>
            </section>
          )}

          {activePanel === 'constructor' && decodedConstructor && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="text-base font-semibold text-slate-900">Constructor 解析结果</h3>
              <div className="mt-4 space-y-2 text-sm text-slate-700">
                <p>函数签名: {decodedConstructor.signature}</p>
              </div>
              <p className="mt-4 text-sm font-medium text-slate-700">参数</p>
              <pre className="mt-4 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                {JSON.stringify(decodedConstructor.args, null, 2)}
              </pre>
            </section>
          )}

          {activePanel === 'rough' && decodedRoughData && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">无 ABI 粗解码结果</h3>
                  <p className="mt-1 text-xs text-slate-500">以下为启发式候选，真实类型仍需 ABI 或源码确认。</p>
                </div>
                <span className="rounded-full border border-cyan-100 bg-cyan-50 px-3 py-1 font-mono text-xs text-cyan-700">
                  {decodedRoughData.selector}
                </span>
              </div>

              {decodedRoughData.dynamicSegments.length > 0 && (
                <div className="mt-5">
                  <p className="text-sm font-medium text-slate-700">动态段候选</p>
                  <div className="mt-2 space-y-3">
                    {decodedRoughData.dynamicSegments.map((segment) => (
                      <div
                        key={`${segment.fromWordIndex}-${segment.byteOffset}`}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700"
                      >
                        <div className="flex flex-wrap gap-2">
                          <span className="font-semibold text-slate-900">{segment.kind}</span>
                          <span>from word #{segment.fromWordIndex}</span>
                          {typeof segment.length === 'number' && <span>length {segment.length}</span>}
                        </div>
                        {segment.values && (
                          <pre className="mt-3 max-h-40 overflow-auto rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs text-slate-700">
                            {JSON.stringify(segment.values, null, 2)}
                          </pre>
                        )}
                        {segment.words && (
                          <pre className="mt-3 max-h-48 overflow-auto rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs text-slate-700">
                            {JSON.stringify(segment.words.map(formatRoughWordForJson), null, 2)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-5">
                <p className="text-sm font-medium text-slate-700">32-byte words</p>
                <div className="mt-2 overflow-hidden rounded-lg border border-slate-200">
                  <div className="grid grid-cols-[76px_1fr] border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500 md:grid-cols-[76px_1fr_1fr]">
                    <span>Word</span>
                    <span>Raw</span>
                    <span className="hidden md:block">候选</span>
                  </div>
                  {decodedRoughData.words.map((word) => (
                    <div
                      key={word.index}
                      className="grid grid-cols-[76px_1fr] gap-3 border-b border-slate-100 px-4 py-3 text-xs last:border-b-0 md:grid-cols-[76px_1fr_1fr]"
                    >
                      <div className="text-slate-500">#{word.index}</div>
                      <div className="break-all font-mono text-slate-700">{word.raw}</div>
                      <div className="space-y-3 text-slate-600">
                        <div className="flex flex-wrap gap-2">
                          {getRoughCandidateOptions(word).map((option) => {
                            const isSelected = (roughCandidateSelection[word.index] || (word.address ? 'address' : 'uint256')) === option.kind;
                            return (
                              <button
                                key={option.kind}
                                type="button"
                                className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                                  isSelected
                                    ? 'border-cyan-700 bg-emerald-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-800'
                                } ${option.disabled ? 'cursor-not-allowed opacity-40 hover:border-slate-200 hover:text-slate-500' : ''}`}
                                disabled={option.disabled}
                                onClick={() =>
                                  setRoughCandidateSelection((current) => ({
                                    ...current,
                                    [word.index]: option.kind,
                                  }))
                                }
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                          {renderSelectedRoughCandidate(word)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

            </section>
          )}
      </div>
    </div>
  );
};

export default TransactionDecoder;
