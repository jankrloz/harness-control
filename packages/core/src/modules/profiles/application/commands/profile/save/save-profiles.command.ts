import type { Command } from "../../../../../../shared/application/index.js";
import type { HarnessProfileConfig } from "../../../../../../shared/domain/index.js";

export class SaveProfilesCommand implements Command<"profiles.save"> {
  readonly type = "profiles.save" as const;

  constructor(readonly profiles: readonly HarnessProfileConfig[]) {}
}
