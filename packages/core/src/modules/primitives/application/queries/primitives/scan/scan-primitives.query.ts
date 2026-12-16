import type { Query } from "../../../../../../shared/application/index.js";
import type { ScanPrimitivesOptions } from "../../../../domain/index.js";

export class ScanPrimitivesQuery implements Query<"primitives.scan"> {
  readonly type = "primitives.scan" as const;

  constructor(readonly options: ScanPrimitivesOptions = {}) {}
}
