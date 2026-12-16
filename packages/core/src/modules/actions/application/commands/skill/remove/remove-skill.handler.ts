import type { CommandHandler } from "../../../../../../shared/application/index.js";
import type { ActionResult } from "../../../../domain/index.js";
import type { ActionService } from "../../../services/action.service.js";
import type { RemoveSkillCommand } from "./remove-skill.command.js";

export class RemoveSkillHandler implements CommandHandler<RemoveSkillCommand, ActionResult> {
  constructor(private readonly actionService: ActionService) {}

  execute(command: RemoveSkillCommand): Promise<ActionResult> {
    return this.actionService.executeRemove(command.skills, command.request);
  }
}
