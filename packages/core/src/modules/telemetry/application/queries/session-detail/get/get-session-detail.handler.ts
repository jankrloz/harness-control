import type { QueryHandler } from "../../../../../../shared/application/index.js";
import type { SessionDetail, SessionScannerPort } from "../../../../domain/index.js";
import type { GetSessionDetailQuery } from "./get-session-detail.query.js";

export class GetSessionDetailHandler implements QueryHandler<GetSessionDetailQuery, SessionDetail> {
  constructor(private readonly sessionScanner: SessionScannerPort) {}

  execute(query: GetSessionDetailQuery): Promise<SessionDetail> {
    return this.sessionScanner.getSessionDetail(query.transcriptPath, query.harnessId);
  }
}
