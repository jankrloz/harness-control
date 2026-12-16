import type { Query } from "../../../../../../shared/application/index.js";
import type { ScanUsageMetricsOptions } from "../../../../domain/index.js";

export class ScanUsageMetricsQuery implements Query<"telemetry.usage-metrics.scan"> {
  readonly type = "telemetry.usage-metrics.scan" as const;

  constructor(readonly options: ScanUsageMetricsOptions = {}) {}
}
