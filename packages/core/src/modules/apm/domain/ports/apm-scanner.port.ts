import type { ApmSnapshot } from "../../../../shared/domain/index.js";

export interface ApmScanOptions {
  readonly workspaceRoots?: readonly string[];
  readonly maxDepth?: number;
  readonly checkOutdated?: boolean;
  readonly homeOverride?: string;
}

export interface ApmScannerPort {
  scan(options?: ApmScanOptions): Promise<ApmSnapshot>;
}
