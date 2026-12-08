"use client";

import { useId, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import ToolIcon from "./ToolIcon";

export type WorkspaceTab = { id: string; label: string; icon?: string; description?: string; content: ReactNode };

export default function ToolWorkspace({ title, description, tabs, defaultTab, children }: {
  title: string; description: string; tabs: WorkspaceTab[]; defaultTab: string; children?: ReactNode;
}) {
  const searchParams = useSearchParams();
  const prefix = useId();
  const active = tabs.find((tab) => tab.id === searchParams.get("tool")) ?? tabs.find((tab) => tab.id === defaultTab) ?? tabs[0];
  const [visited, setVisited] = useState<string[]>([]);

  function selectTab(id: string) {
    if (active.id === id) return;
    setVisited((previous) => [...new Set([...previous, active.id, id])]);
    const url = new URL(window.location.href);
    url.searchParams.set("tool", id);
    window.history.pushState(null, "", url);
  }

  return (
    <div className="tool-page workspace">
      <div className="tool-heading"><div className="eyebrow">WORKSPACE</div><h1>{title}</h1><p>{description}</p></div>
      <div className="workspace-tabs" role="tablist" aria-label={title}>
        {tabs.map((tab, index) => <button key={tab.id} type="button" id={`${prefix}-tab-${tab.id}`} role="tab" aria-selected={active.id === tab.id} aria-controls={`${prefix}-panel-${tab.id}`} tabIndex={active.id === tab.id ? 0 : -1} onClick={() => selectTab(tab.id)} onKeyDown={(event) => {
          let next = index;
          if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
          else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
          else if (event.key === "Home") next = 0;
          else if (event.key === "End") next = tabs.length - 1;
          else return;
          event.preventDefault();
          selectTab(tabs[next].id);
          document.getElementById(`${prefix}-tab-${tabs[next].id}`)?.focus();
        }}>{tab.icon && <ToolIcon name={tab.icon} size={16} />}{tab.label}</button>)}
      </div>
      {children}
      {tabs.map((tab) => <div key={tab.id} id={`${prefix}-panel-${tab.id}`} role="tabpanel" aria-labelledby={`${prefix}-tab-${tab.id}`} hidden={active.id !== tab.id} className="tool-panel" tabIndex={0}>
        {tab.description && <p className="panel-description">{tab.description}</p>}
        {(active.id === tab.id || visited.includes(tab.id)) && tab.content}
      </div>)}
    </div>
  );
}
