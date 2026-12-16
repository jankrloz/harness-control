import type { Command } from "../../../../../../shared/application/index.js";
import type { HookCleanupRequest } from "../../../../domain/index.js";

export class CleanupHookCommand implements Command<"actions.hook.cleanup"> {
  readonly type = "actions.hook.cleanup" as const;

  constructor(readonly request: HookCleanupRequest) {}
}
