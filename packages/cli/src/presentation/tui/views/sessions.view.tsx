import type { SessionDetail, SessionSummary } from "@harness-control/core";

export interface SessionsViewProps {
  readonly sessions: readonly SessionSummary[];
  readonly sessionIdx: number;
  readonly pageSize: number;
  readonly selectedSessionDetail: SessionDetail | null;
}

export function SessionsView({
  sessions,
  sessionIdx,
  pageSize,
  selectedSessionDetail,
}: SessionsViewProps) {
  return (
    <box
      border="round"
      borderColor="brightBlack"
      flexDirection="column"
      flexGrow={1}
      width="100%"
      padding={1}
    >
      {selectedSessionDetail ? (
        <box flexDirection="column" gap={1}>
          <text bold color="cyan">
            {` ${selectedSessionDetail.title} (${selectedSessionDetail.harnessId})`}
          </text>
          <text dim>
            {` ${selectedSessionDetail.promptCount} prompts · ${selectedSessionDetail.totalTokens.toLocaleString()} tokens · $${selectedSessionDetail.estimatedCostUsd.toFixed(4)} · [Esc] Back`}
          </text>
          <text dim>{` Path: ${selectedSessionDetail.transcriptPath}`}</text>
          <divider />
          {selectedSessionDetail.messages.slice(-8).map((m, idx) => (
            <box key={idx} flexDirection="column">
              <text bold color={m.role === "user" ? "cyan" : "green"}>
                {` ${m.role === "user" ? "You" : "Assistant"}:`}
              </text>
              <text>{`   ${m.content.replace(/\s+/g, " ").slice(0, 120)}`}</text>
            </box>
          ))}
        </box>
      ) : (
        <box flexDirection="column">
          <text bold color="cyan">
            {` Sessions — ${sessions.length} transcripts`}
          </text>
          <divider />
          {sessions.length === 0 ? (
            <text dim> No sessions discovered.</text>
          ) : (
            sessions.slice(0, pageSize).map((s, idx) => {
              const isActive = idx === sessionIdx;
              return (
                <text key={s.id} bold={isActive} color={isActive ? "cyan" : "white"}>
                  {`${isActive ? ">" : " "} [${s.harnessId.slice(0, 10).padEnd(10)}] ${s.title.slice(0, 42).padEnd(42)} ${(s.model ?? "-").slice(0, 20).padEnd(20)} ${s.id.slice(0, 8)}`}
                </text>
              );
            })
          )}
        </box>
      )}
    </box>
  );
}
