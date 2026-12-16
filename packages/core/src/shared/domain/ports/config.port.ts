import type { HarnessDefinition, HarnessProfileConfig } from "../types/harness.type.js";

export interface HarnessManagerConfig {
  readonly workspaceRoots: readonly string[];
  readonly customHarnesses: readonly HarnessDefinition[];
  readonly profiles?: readonly HarnessProfileConfig[];
  readonly maxScanDepth: number;
  readonly checkRemoteUpdates: boolean;
  readonly daemonScanIntervalMinutes?: number;
}

export interface ConfigPort {
  loadConfig(): Promise<HarnessManagerConfig>;
  saveConfig(config: HarnessManagerConfig): Promise<void>;
}
