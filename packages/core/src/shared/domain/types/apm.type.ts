export type ApmScope = "user" | "project";

export type ApmDependencyStatus = "installed" | "outdated" | "missing" | "modified" | "unknown";

export interface ApmDependency {
  readonly name: string;
  readonly source: string;
  readonly virtualPath?: string;
  readonly host?: string;
  readonly scope: ApmScope;
  readonly currentVersion?: string;
  readonly currentCommit?: string;
  readonly latestVersion?: string;
  readonly latestCommit?: string;
  readonly updateAvailable: boolean;
  readonly status: ApmDependencyStatus;
  readonly manifestPath: string;
  readonly lockfilePath?: string;
  readonly deployedPaths: readonly string[];
}

export interface ApmMcpDependency {
  readonly name: string;
  readonly transport?: string;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly registry?: boolean;
}

export interface ApmManifestRecord {
  readonly id: string;
  readonly name: string;
  readonly version?: string;
  readonly description?: string;
  readonly scope: ApmScope;
  readonly rootDir: string;
  readonly manifestPath: string;
  readonly lockfilePath?: string;
  readonly hasLockfile: boolean;
  readonly dependencies: readonly ApmDependency[];
  readonly mcpDependencies: readonly ApmMcpDependency[];
  readonly outdatedCount: number;
  readonly totalDependencies: number;
}

export interface ApmOutdatedEntry {
  readonly packageSpec: string;
  readonly current: string;
  readonly latest: string;
  readonly status: "outdated" | "up-to-date" | "unknown";
  readonly source: string;
  readonly scope: ApmScope;
  readonly rootDir: string;
}

export interface ApmSnapshot {
  readonly scannedAt: string;
  readonly manifests: readonly ApmManifestRecord[];
  readonly totalManifests: number;
  readonly totalDependencies: number;
  readonly outdatedCount: number;
  readonly warnings: readonly string[];
}
