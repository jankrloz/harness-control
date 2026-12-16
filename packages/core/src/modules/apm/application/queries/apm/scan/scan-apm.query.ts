import type { Query } from "../../../../../../shared/application/index.js";
import type { ApmScanOptions } from "../../../../domain/index.js";

export class ScanApmQuery implements Query<"apm.scan"> {
  readonly type = "apm.scan" as const;

  constructor(readonly options: ApmScanOptions = {}) {}
}
