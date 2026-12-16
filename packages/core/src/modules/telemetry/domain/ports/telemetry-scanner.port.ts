import type { HarnessId, HarnessProfileRef } from "../../../../shared/domain/index.js";
import type { SessionDetail, SessionSummary } from "../entities/session.entity.js";
import type { UsageDashboardSnapshot } from "../value-objects/usage-metrics.value-object.js";

export interface ScanSessionsOptions {
  readonly homeOverride?: string;
  readonly limit?: number;
  readonly profiles?: readonly HarnessProfileRef[];
}

export interface ScanUsageMetricsOptions {
  readonly homeOverride?: string;
  readonly profiles?: readonly HarnessProfileRef[];
  readonly maxFilesPerHarness?: number;
}

export interface SessionScannerPort {
  scanSessions(options?: ScanSessionsOptions): Promise<SessionSummary[]>;
  getSessionDetail(transcriptPath: string, harnessId: HarnessId): Promise<SessionDetail>;
}

export interface UsageMetricsScannerPort {
  scanUsageMetrics(options?: ScanUsageMetricsOptions): Promise<UsageDashboardSnapshot>;
}
