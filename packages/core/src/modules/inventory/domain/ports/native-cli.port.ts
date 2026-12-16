import type {
  HarnessDefinition,
  HarnessId,
  HarnessProfile,
  PackageManager,
  Scope,
} from "../../../../shared/domain/index.js";

export interface NativeCliSkillEntry {
  readonly name: string;
  readonly owningManager: PackageManager;
  readonly managedId?: string;
  readonly harnessId?: HarnessId;
  readonly profile?: string;
  readonly profilePath?: string;
  readonly scope?: Scope;
  readonly installPath?: string;
  readonly author?: string;
  readonly sourceRepo?: string;
  readonly version?: string;
  readonly updateAvailable?: boolean;
  readonly latestVersion?: string;
}

export interface NativeCliScanResult {
  readonly entries: readonly NativeCliSkillEntry[];
  readonly warnings: readonly string[];
}

export interface NativeCliDiscoverOptions {
  readonly workspaceRoots?: readonly string[];
  readonly profiles?: readonly HarnessProfile[];
}

export interface NativeCliPort {
  discoverAll(
    harnesses: readonly HarnessDefinition[],
    options?: NativeCliDiscoverOptions,
  ): Promise<NativeCliScanResult>;
}
