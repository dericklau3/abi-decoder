import { Suspense } from "react";
import AppShell from "../components/AppShell";
import { InspectWorkspace } from "../components/Workspaces";

export default function Page() {
  return <AppShell><Suspense fallback={<div className="workspace-loading">正在准备工具…</div>}><InspectWorkspace defaultTab="storage" /></Suspense></AppShell>;
}
