import type { CommandHandler } from "../../../../../../shared/application/index.js";
import type { ActionResult } from "../../../../domain/index.js";
import type { ActionService } from "../../../services/action.service.js";
import type { InstallSkillCommand } from "./install-skill.command.js";

export class InstallSkillHandler implements CommandHandler<InstallSkillCommand, ActionResult> {
  constructor(private readonly actionService: ActionService) {}

  execute(command: InstallSkillCommand): Promise<ActionResult> {
    return this.actionService.executeInstall(command.request);
  }
}
