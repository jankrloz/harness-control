import type { CommandHandler } from "../../../../../../shared/application/index.js";
import type { ActionResult } from "../../../../domain/index.js";
import type { ActionService } from "../../../services/action.service.js";
import type { CleanupHookCommand } from "./cleanup-hook.command.js";

export class CleanupHookHandler implements CommandHandler<CleanupHookCommand, ActionResult> {
  constructor(private readonly actionService: ActionService) {}

  execute(command: CleanupHookCommand): Promise<ActionResult> {
    return this.actionService.executeHookCleanup(command.request);
  }
}
