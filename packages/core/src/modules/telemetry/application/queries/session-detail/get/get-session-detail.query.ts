import type { Query } from "../../../../../../shared/application/index.js";
import type { HarnessId } from "../../../../../../shared/domain/index.js";

export class GetSessionDetailQuery implements Query<"telemetry.session-detail.get"> {
  readonly type = "telemetry.session-detail.get" as const;

  constructor(
    readonly transcriptPath: string,
    readonly harnessId: HarnessId,
  ) {}
}
