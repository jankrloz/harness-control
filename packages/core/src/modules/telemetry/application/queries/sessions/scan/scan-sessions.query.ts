import type { Query } from "../../../../../../shared/application/index.js";
import type { ScanSessionsOptions } from "../../../../domain/index.js";

export class ScanSessionsQuery implements Query<"telemetry.sessions.scan"> {
  readonly type = "telemetry.sessions.scan" as const;

  constructor(readonly options: ScanSessionsOptions = {}) {}
}
