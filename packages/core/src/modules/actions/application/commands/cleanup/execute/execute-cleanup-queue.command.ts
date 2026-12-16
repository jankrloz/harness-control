import type { Command } from "../../../../../../shared/application/index.js";
import type { SkillRecord } from "../../../../../../shared/domain/index.js";
import type { CleanupQueueItem } from "../../../../domain/index.js";

export class ExecuteCleanupQueueCommand implements Command<"actions.cleanup.execute"> {
  readonly type = "actions.cleanup.execute" as const;

  constructor(
    readonly skills: readonly SkillRecord[],
    readonly queue: readonly CleanupQueueItem[],
  ) {}
}
