import type { QueryHandler } from "../../../../../../shared/application/index.js";
import type { PrimitivesSnapshot } from "../../../../../../shared/domain/index.js";
import type { PrimitivesScannerPort } from "../../../../domain/index.js";
import type { ScanPrimitivesQuery } from "./scan-primitives.query.js";

export class ScanPrimitivesHandler implements QueryHandler<
  ScanPrimitivesQuery,
  PrimitivesSnapshot
> {
  constructor(private readonly scanner: PrimitivesScannerPort) {}

  execute(query: ScanPrimitivesQuery): Promise<PrimitivesSnapshot> {
    return this.scanner.scan(query.options);
  }
}
