import type { HarnessId } from "./harness-id.type.js";
import type { PackageManager } from "./package-manager.type.js";
import type { Scope } from "./scope.type.js";

export interface PrimitiveExposure {
  readonly harnessId: HarnessId;
  readonly scope: Scope;
  readonly profile?: string;
  readonly profilePath?: string;
  readonly path: string;
  readonly detail?: string;
  readonly linkType?: "symlink" | "copy" | "config";
}

export interface HookEntryDetails {
  readonly event: string;
  readonly matcher?: string;
  readonly command: string;
  readonly targetPath?: string;
  readonly targetExists?: boolean;
  readonly toolGroup?: string;
  readonly profile?: string;
  readonly profilePath?: string;
  readonly configPath?: string;
  readonly broken?: boolean;
}

export interface McpServerEntry {
  readonly id: string;
  readonly name: string;
  readonly commandOrUrl: string;
  readonly transport: "stdio" | "http" | "sse";
  readonly harnesses: readonly HarnessId[];
  readonly configPaths: readonly string[];
  readonly scope: "global" | "project" | "mixed";
  readonly owningManager: PackageManager;
  readonly exposures: readonly PrimitiveExposure[];
  readonly hasDrift: boolean;
  readonly driftSummary?: string;
  readonly estimatedTokens: number;
}

export interface PrimitiveEntry {
  readonly id: string;
  readonly kind: "command" | "prompt" | "hook" | "lsp";
  readonly name: string;
  readonly harnessId: HarnessId;
  readonly profile?: string;
  readonly path: string;
  readonly detail?: string;
  readonly scope: Scope;
  readonly owningManager: PackageManager;
  readonly exposures: readonly PrimitiveExposure[];
  readonly hasDrift: boolean;
  readonly driftSummary?: string;
  readonly estimatedTokens: number;
  readonly hook?: HookEntryDetails;
}

export type HookEntry = PrimitiveEntry & {
  readonly kind: "hook";
  readonly hook: HookEntryDetails;
};

export interface PrimitivesSummary {
  readonly totalPrimitives: number;
  readonly driftedCount: number;
  readonly totalEstimatedTokens: number;
}

export interface PrimitivesSnapshot {
  readonly scannedAt: string;
  readonly mcpServers: readonly McpServerEntry[];
  readonly commands: readonly PrimitiveEntry[];
  readonly prompts: readonly PrimitiveEntry[];
  readonly hooks: readonly PrimitiveEntry[];
  readonly lsps: readonly PrimitiveEntry[];
  readonly summary: PrimitivesSummary;
}
