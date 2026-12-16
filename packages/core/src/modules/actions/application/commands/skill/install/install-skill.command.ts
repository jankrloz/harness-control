import type { Command } from "../../../../../../shared/application/index.js";
import type { InstallSkillRequest } from "../../../../domain/index.js";

export class InstallSkillCommand implements Command<"actions.skill.install"> {
  readonly type = "actions.skill.install" as const;

  constructor(readonly request: InstallSkillRequest) {}
}
