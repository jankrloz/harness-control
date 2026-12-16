import type { Command } from "../../../../../../shared/application/index.js";
import type { SkillRecord } from "../../../../../../shared/domain/index.js";
import type { UpgradeRequest } from "../../../../domain/index.js";

export class UpgradeSkillCommand implements Command<"actions.skill.upgrade"> {
  readonly type = "actions.skill.upgrade" as const;

  constructor(
    readonly skills: readonly SkillRecord[],
    readonly request: UpgradeRequest,
  ) {}
}
