import type { Command } from "../../../../../../shared/application/index.js";
import type { SkillRecord } from "../../../../../../shared/domain/index.js";
import type { RemoveSkillRequest } from "../../../../domain/index.js";

export class RemoveSkillCommand implements Command<"actions.skill.remove"> {
  readonly type = "actions.skill.remove" as const;

  constructor(
    readonly skills: readonly SkillRecord[],
    readonly request: RemoveSkillRequest,
  ) {}
}
