import type { CleanupActionChoice, PrimitiveKind, RemoveTargetScope } from "@harness-control/core";

export type PrimitiveTabKind = Exclude<PrimitiveKind, "skill"> | "apm";

export type ModuleId =
  | "overview"
  | "skills"
  | "sessions"
  | "primitives"
  | "tokens"
  | "projects"
  | "sources"
  | "cleanup"
  | "daemon";

export type FilterMode = "all" | "broken" | "drift" | "updates";
export type SortMode = "name" | "desc" | "full" | "projects";

export interface CleanupDecision {
  readonly selected: boolean;
  readonly action: CleanupActionChoice;
  readonly targetScope: RemoveTargetScope;
}

export const MODULES: readonly { id: ModuleId; key: string; label: string; group: string }[] = [
  { id: "overview", key: "1", label: "Overview", group: "MONITOR" },
  { id: "sessions", key: "2", label: "Sessions", group: "MONITOR" },
  { id: "tokens", key: "3", label: "Tokens", group: "MONITOR" },
  { id: "skills", key: "4", label: "Skills", group: "PRIMITIVES" },
  { id: "primitives", key: "5", label: "Primitives", group: "PRIMITIVES" },
  { id: "cleanup", key: "6", label: "Cleanup", group: "MAINTAIN" },
  { id: "projects", key: "7", label: "Projects", group: "MAINTAIN" },
  { id: "sources", key: "8", label: "Sources", group: "MAINTAIN" },
  { id: "daemon", key: "9", label: "Daemon", group: "MAINTAIN" },
];

export const SORT_CYCLE: readonly SortMode[] = ["name", "desc", "full", "projects"];
