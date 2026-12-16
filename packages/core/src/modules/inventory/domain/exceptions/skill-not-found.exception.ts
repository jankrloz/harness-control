import { DomainException } from "../../../../shared/domain/index.js";

export class SkillNotFoundException extends DomainException {
  constructor(skillId: string) {
    super("SKILL_NOT_FOUND", `Skill '${skillId}' was not found in inventory.`, { skillId });
  }
}
