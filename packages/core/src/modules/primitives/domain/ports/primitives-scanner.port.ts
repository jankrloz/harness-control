import type { HarnessProfileRef, PrimitivesSnapshot } from "../../../../shared/domain/index.js";

export interface ScanPrimitivesOptions {
  readonly homeOverride?: string;
  readonly workspaceRoots?: readonly string[];
  readonly maxScanDepth?: number;
  readonly profiles?: readonly HarnessProfileRef[];
}

export interface PrimitivesScannerPort {
  scan(options?: ScanPrimitivesOptions): Promise<PrimitivesSnapshot>;
}
