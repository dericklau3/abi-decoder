import { useState } from "react";
import { selectedPreset, valid, type Choice, type Preset, type Version } from "./preferences";
import { v3Networks } from "./v3";

const v2: Record<number, string> = {
  1: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
  11155111: "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3",
  97: "0xD99D1c33F9fC3444f8101754aBC46c52416550D1",
  56: "0x10ed43c718714eb63d5aa57b78b54704e256024e",
};

// 同一链、同一版本的其他兼容部署可按名称追加到对应数组。
const additional: Record<number, Partial<Record<Version, Preset[]>>> = {
  97: { V2: [], V3: [] },
};

export function presets(chain: number, version: Version, networkName = ""): Preset[] {
  const address = version === "V2" ? v2[chain] : v3Networks[chain]?.router;
  const network = chain === 97 ? "bsctest" : networkName;
  const name = chain === 97
    ? version === "V3" ? "pancake v3 SwapRouter02" : "pancake v2"
    : version === "V3" ? "V3 SwapRouter02" : chain === 56 ? "PancakeSwap V2" : "Uniswap V2";
  return [
    ...(address ? [{ name, address }] : []),
    ...(additional[chain]?.[version] ?? []),
  ].filter(item => valid(item.address))
    .map(item => ({ ...item, name: `${network} ${item.name}`.trim() }));
}

export function RouterSettings({ list, value, save, close }: {
  list: Preset[];
  value: Choice;
  save: (choice: Choice) => void;
  close: () => void;
}) {
  const [custom, setCustom] = useState(value.custom || !list.length);
  const [address, setAddress] = useState(value.address);
  const [preset, setPreset] = useState(() => selectedPreset(list, value));
  const [open, expand] = useState(false);
  const [search, filter] = useState("");
  const options = list.filter(item =>
    (item.name + " " + item.address).toLowerCase().includes(search.trim().toLowerCase()),
  );
  function toggle(next: boolean) {
    expand(next);
    filter("");
  }
  return (
    <>
      {preset && (
        <div className="sw-mode" data-active={!custom}>
          <label>
            <input type="radio" name="router" checked={!custom} onChange={() => setCustom(false)} />
            默认 Router
          </label>
          {!custom && (
            <div onKeyDown={event => {
              if (open && event.key === "Escape") {
                event.preventDefault();
                toggle(false);
              }
            }}>
              <button className="sw-row sw-pick" aria-expanded={open} onClick={() => toggle(!open)}>
                {preset.name}<span>{open ? "⌃" : "⌄"}</span>
              </button>
              {open ? (
                <div className="sw-menu">
                  <input autoFocus type="search" placeholder="搜索名称或合约地址"
                    value={search} onChange={e => filter(e.target.value)} />
                  <div>
                    {options.map(item => (
                      <button key={item.address} title={item.address}
                        aria-pressed={item.address === preset.address}
                        onClick={() => { setPreset(item); toggle(false); }}>
                        {item.name} {item.address === preset.address && "✓"}
                        <small>{item.address.slice(0, 10)}…{item.address.slice(-8)}</small>
                      </button>
                    ))}
                    {!options.length && <p>未找到匹配的 Router</p>}
                  </div>
                </div>
              ) : <code>{preset.address}</code>}
            </div>
          )}
        </div>
      )}
      <div className="sw-mode" data-active={custom}>
        <label>
          <input type="radio" name="router" checked={custom}
            onChange={() => { setCustom(true); toggle(false); }} />
          自定义地址
          {value.address && <small>已保存</small>}
        </label>
        {custom && (
          <>
            <input value={address} autoComplete="off" spellCheck={false}
              placeholder="粘贴 Router 合约地址"
              onChange={e => setAddress(e.target.value.trim())} />
            <small className="sw-warn">{address && !valid(address)
              ? "请输入有效的非零地址" : "授权前请核对合约地址及版本。"}</small>
          </>
        )}
      </div>
      <div className="sw-actions">
        <button onClick={close}>取消</button>
        <button className="sw-primary" disabled={custom ? !valid(address) : !preset}
          onClick={() => save({
            custom, address: custom ? address : value.address, preset: preset?.address ?? "",
          })}>应用</button>
      </div>
    </>
  );
}
