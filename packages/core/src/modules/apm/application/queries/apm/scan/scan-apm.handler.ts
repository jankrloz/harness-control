import type { QueryHandler } from "../../../../../../shared/application/index.js";
import type { ApmSnapshot } from "../../../../../../shared/domain/index.js";
import type { ApmScannerPort } from "../../../../domain/index.js";
import type { ScanApmQuery } from "./scan-apm.query.js";

export class ScanApmHandler implements QueryHandler<ScanApmQuery, ApmSnapshot> {
  constructor(private readonly apmScanner: ApmScannerPort) {}

  execute(query: ScanApmQuery): Promise<ApmSnapshot> {
    return this.apmScanner.scan(query.options);
  }
}
