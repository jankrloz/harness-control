import type { Query } from "../../../../../../shared/application/index.js";
import type {
  HarnessDefinition,
  HarnessManagerConfig,
  HarnessProfile,
} from "../../../../../../shared/domain/index.js";

export class ScanInventoryQuery implements Query<"inventory.scan"> {
  readonly type = "inventory.scan" as const;

  constructor(
    readonly harnesses: readonly HarnessDefinition[],
    readonly config: HarnessManagerConfig,
    readonly profiles?: readonly HarnessProfile[],
  ) {}
}
