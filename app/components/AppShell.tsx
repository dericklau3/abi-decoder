"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "./wallet/WalletProvider";
import Link from "next/link";
import Image from "next/image";
import chainboxIcon from "../../public/brand/chainbox.png";
import { usePathname } from "next/navigation";
import { getToolForPath, tools } from "./tool-navigation";
import ToolIcon from "./ToolIcon";

function WalletConnectControl() {
  const { account, chainId, networkName, openWalletModal, isConnecting } = useWallet();
  return (
    <div className="wallet-controls">
      {account && chainId !== null && <button className="cb-button network-button" type="button" onClick={openWalletModal}><span className="status-dot" />{networkName || `Chain #${chainId}`}</button>}
      <button className="cb-button wallet-button" type="button" onClick={openWalletModal}>
        <ToolIcon name="wallet" />
        <span>{account ? `${account.slice(0, 6)}…${account.slice(-4)}` : isConnecting ? "连接中…" : "连接钱包"}</span>
      </button>
    </div>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const pathname = usePathname();
  const active = getToolForPath(pathname);
  const sidebarRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, []);

  useEffect(() => {
    if (!isSidebarOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    if (window.innerWidth < 1024) document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || window.innerWidth >= 1024) return;
      const controls = sidebarRef.current?.querySelectorAll<HTMLElement>("a[href], button, input");
      if (!controls?.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", trapFocus);
    return () => {
      document.body.style.overflow = oldOverflow;
      window.removeEventListener("keydown", trapFocus);
      previous?.focus();
    };
  }, [isSidebarOpen]);

  return (
    <div className="chainbox-app">
      <aside ref={sidebarRef} id="chainbox-sidebar" aria-label="工具导航" className={`chainbox-sidebar ${isSidebarOpen ? "is-open" : ""}`}>
        <div className="brand-row">
          <Link href="/" className="brand" onClick={() => setIsSidebarOpen(false)} aria-label="Chainbox 首页"><Image src={chainboxIcon} width={36} height={36} alt="" className="brand-icon" priority /><span>Chainbox<small>链上开发工具</small></span></Link>
          <button type="button" className="icon-button mobile-only" aria-label="关闭侧边栏" onClick={() => setIsSidebarOpen(false)}><ToolIcon name="close" /></button>
        </div>
        <nav className="sidebar-nav" aria-label="主导航">
          {["常用", "链上", "实用"].map((group) => {
            const items = tools.filter((tool) => tool.group === group);
            return items.length > 0 && <div className="nav-group" key={group}><p className="nav-group-label">{group}</p>{items.map((tool) => <Link key={tool.id} href={tool.href} aria-current={active?.id === tool.id ? "page" : undefined} className={`nav-link ${active?.id === tool.id ? "is-active" : ""}`} onClick={() => setIsSidebarOpen(false)}><ToolIcon name={tool.icon} /><span>{tool.name}</span>{active?.id === tool.id && <span className="nav-active-dot" />}</Link>)}</div>;
          })}
        </nav>
        <div className="sidebar-bottom"><a href="https://github.com/dericklau3/abi-decoder" target="_blank" rel="noreferrer" className="sidebar-github">GitHub <span aria-hidden="true">↗</span></a><p>Built for the everyday onchain.</p></div>
      </aside>
      {isSidebarOpen && <button className="sidebar-backdrop" type="button" aria-label="关闭侧边栏遮罩" onClick={() => setIsSidebarOpen(false)} />}
      <div className="chainbox-main">
        <header className="chainbox-topbar">
          <div className="topbar-location"><button className="icon-button mobile-only" type="button" aria-label="打开侧边栏" aria-expanded={isSidebarOpen} aria-controls="chainbox-sidebar" onClick={() => setIsSidebarOpen(true)}><ToolIcon name="menu" /></button><span className="breadcrumb-brand">Chainbox</span><span className="breadcrumb-divider">/</span><span>{active?.name ?? "工具"}</span></div>
          <WalletConnectControl />
        </header>
        <main id="main-content" className="chainbox-content">{children}</main>
        <footer className="chainbox-footer"><span><span className="status-dot" />Chainbox</span><span>专注每一次链上操作</span></footer>
      </div>
    </div>
  );
}
