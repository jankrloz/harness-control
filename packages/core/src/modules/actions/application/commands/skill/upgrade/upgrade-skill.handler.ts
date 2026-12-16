import type { CommandHandler } from "../../../../../../shared/application/index.js";
import type { ActionResult } from "../../../../domain/index.js";
import type { ActionService } from "../../../services/action.service.js";
import type { UpgradeSkillCommand } from "./upgrade-skill.command.js";

export class UpgradeSkillHandler implements CommandHandler<UpgradeSkillCommand, ActionResult> {
  constructor(private readonly actionService: ActionService) {}

  execute(command: UpgradeSkillCommand): Promise<ActionResult> {
    return this.actionService.executeUpgrade(command.skills, command.request);
  }
}
