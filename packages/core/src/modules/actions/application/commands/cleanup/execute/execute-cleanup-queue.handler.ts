import type { CommandHandler } from "../../../../../../shared/application/index.js";
import type { CleanupExecuteResponse } from "../../../../domain/index.js";
import type { ActionService } from "../../../services/action.service.js";
import { executeCleanupQueue } from "../../../services/cleanup.service.js";
import type { ExecuteCleanupQueueCommand } from "./execute-cleanup-queue.command.js";

export class ExecuteCleanupQueueHandler implements CommandHandler<
  ExecuteCleanupQueueCommand,
  CleanupExecuteResponse
> {
  constructor(private readonly actionService: ActionService) {}

  execute(command: ExecuteCleanupQueueCommand): Promise<CleanupExecuteResponse> {
    return executeCleanupQueue(this.actionService, command.skills, command.queue);
  }
}
