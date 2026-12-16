import type { PrimitiveKind } from "@harness-control/core";
import type { PrimitiveTabId, ViewId } from "@shared/contracts/contracts";
import {
  Boxes,
  Compass,
  Cpu,
  FolderGit2,
  History,
  Home,
  Layers,
  Package,
  Sparkles,
} from "lucide-react";

export const PRIMITIVE_NAV: readonly { id: PrimitiveKind; label: string; enabled: boolean }[] = [
  { id: "skill", label: "Skills", enabled: true },
  { id: "mcp", label: "MCP Servers", enabled: true },
  { id: "hook", label: "Hooks", enabled: true },
  { id: "command", label: "Commands", enabled: true },
  { id: "lsp", label: "LSPs", enabled: true },
  { id: "prompt", label: "Prompts", enabled: true },
];

export const VIEW_TITLES: Record<ViewId, string> = {
  home: "Home",
  inventory: "Skills",
  cleanup: "Cleanup",
  apm: "APM Packages",
  discover: "Discover",
  tokens: "Token Usage",
  projects: "Projects & Drift",
  sources: "Sources & Catalog",
  sessions: "Sessions",
  primitives: "Primitives",
};

export const VIEW_SUBTITLES: Record<ViewId, string> = {
  home: "Workspace overview and quick health actions",
  inventory: "Installed skills across global and project harnesses",
  cleanup: "Broken symlinks, duplicates, and redundant copies",
  apm: "User and project apm.yml manifests, locks, and updates",
  discover: "Search and install skills via native package managers",
  tokens: "Context footprint, active usage, and model cost",
  projects: "Project workspaces and cross-harness drift",
  sources: "Upstream repositories, authors, and update channels",
  sessions: "Recent transcripts, token usage, and conversation history",
  primitives: "MCP servers, hooks, commands, LSPs, and prompts",
};

export const VIEW_ICONS: Record<ViewId, typeof Layers> = {
  home: Home,
  inventory: Layers,
  cleanup: Sparkles,
  apm: Boxes,
  discover: Compass,
  tokens: Cpu,
  projects: FolderGit2,
  sources: Package,
  sessions: History,
  primitives: Boxes,
};

export const VALID_VIEWS: readonly ViewId[] = [
  "home",
  "inventory",
  "cleanup",
  "apm",
  "discover",
  "tokens",
  "projects",
  "sources",
  "sessions",
  "primitives",
];

export function isPrimitiveTabId(value: string | undefined): value is PrimitiveTabId {
  return (
    value === "mcp" ||
    value === "command" ||
    value === "prompt" ||
    value === "hook" ||
    value === "lsp"
  );
}

export function navigateWithTransition(update: () => void, focusId = "main-content"): void {
  const applyFocus = () => {
    queueMicrotask(() => {
      document.getElementById(focusId)?.focus({ preventScroll: true });
    });
  };
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> };
  };
  if (!doc.startViewTransition) {
    update();
    applyFocus();
    return;
  }
  const transition = doc.startViewTransition(update);
  void transition.finished.finally(applyFocus);
}

export function buildLocationHash(params: {
  readonly view: ViewId;
  readonly selectedSkillId: string | null;
  readonly primitiveTab: PrimitiveTabId;
  readonly selectedPrimitiveName: string | null;
  readonly selectedSessionId: string | null;
}): string {
  const { view, selectedSkillId, primitiveTab, selectedPrimitiveName, selectedSessionId } = params;
  if (view === "inventory") {
    return selectedSkillId ? `#/skills/${encodeURIComponent(selectedSkillId)}` : "#/skills";
  }
  if (view === "primitives") {
    return selectedPrimitiveName
      ? `#/primitives/${primitiveTab}/${encodeURIComponent(selectedPrimitiveName)}`
      : `#/primitives/${primitiveTab}`;
  }
  if (view === "sessions" && selectedSessionId) {
    return `#/sessions/${encodeURIComponent(selectedSessionId)}`;
  }
  return `#/${view}`;
}
