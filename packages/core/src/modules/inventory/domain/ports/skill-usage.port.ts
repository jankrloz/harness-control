import type { SkillUsageInfo } from "../../../../shared/domain/index.js";

export interface SkillUsagePort {
  collectUsage(): Promise<ReadonlyMap<string, SkillUsageInfo>>;
}
