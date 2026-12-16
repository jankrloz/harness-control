import type { QueryHandler } from "../../../../../../shared/application/index.js";
import type { SessionScannerPort, SessionSummary } from "../../../../domain/index.js";
import type { ScanSessionsQuery } from "./scan-sessions.query.js";

export class ScanSessionsHandler implements QueryHandler<ScanSessionsQuery, SessionSummary[]> {
  constructor(private readonly sessionScanner: SessionScannerPort) {}

  execute(query: ScanSessionsQuery): Promise<SessionSummary[]> {
    return this.sessionScanner.scanSessions(query.options);
  }
}
