import type { Query } from "../../../../../../shared/application/index.js";

export class ListProfilesQuery implements Query<"profiles.list"> {
  readonly type = "profiles.list" as const;

  constructor(readonly overrideHome?: string) {}
}
