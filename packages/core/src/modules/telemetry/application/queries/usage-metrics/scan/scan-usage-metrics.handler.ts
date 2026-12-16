import type { QueryHandler } from "../../../../../../shared/application/index.js";
import type { UsageDashboardSnapshot, UsageMetricsScannerPort } from "../../../../domain/index.js";
import type { ScanUsageMetricsQuery } from "./scan-usage-metrics.query.js";

export class ScanUsageMetricsHandler implements QueryHandler<
  ScanUsageMetricsQuery,
  UsageDashboardSnapshot
> {
  constructor(private readonly usageMetricsScanner: UsageMetricsScannerPort) {}

  execute(query: ScanUsageMetricsQuery): Promise<UsageDashboardSnapshot> {
    return this.usageMetricsScanner.scanUsageMetrics(query.options);
  }
}
