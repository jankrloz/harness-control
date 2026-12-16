import type { CleanupCandidate, CleanupPreviewResponse } from "@harness-control/core";
import type { CleanupDecision } from "../tui.types.js";

export interface CleanupViewProps {
  readonly cleanupCandidates: readonly CleanupCandidate[];
  readonly cleanupIdx: number;
  readonly cleanupDecisions: Record<string, CleanupDecision>;
  readonly cleanupPreview: CleanupPreviewResponse | null;
  readonly pageSize: number;
}

export function CleanupView({
  cleanupCandidates,
  cleanupIdx,
  cleanupDecisions,
  cleanupPreview,
  pageSize,
}: CleanupViewProps) {
  const start = Math.max(
    0,
    Math.min(cleanupIdx - 4, Math.max(0, cleanupCandidates.length - pageSize)),
  );

  return (
    <box
      border="rounded"
      borderColor="cyan"
      flexGrow={1}
      width="100%"
      flexDirection="column"
      padding={1}
    >
      <text bold color="cyan">
        {` Cleanup Planner — ${cleanupCandidates.length} candidates`}
      </text>
      {cleanupPreview && (
        <text color="green">
          {` Queue: ${cleanupPreview.impact.removeCount} rm · ${cleanupPreview.impact.migrateCount} apm · -${cleanupPreview.impact.tokensSavedDesc} desc (-${cleanupPreview.impact.tokensSavedDescPct}%) · -${cleanupPreview.impact.tokensSavedFull} full (-${cleanupPreview.impact.tokensSavedFullPct}%)`}
        </text>
      )}
      <divider />
      {cleanupCandidates.length === 0 ? (
        <text dim> No cleanup issues detected.</text>
      ) : (
        cleanupCandidates.slice(start, start + pageSize).map((c, idx) => {
          const isActive = start + idx === cleanupIdx;
          const dec = cleanupDecisions[`${c.category}:${c.skillId}`];
          const mark = dec?.selected ? "[x]" : "[ ]";
          const act = dec?.action ?? c.recommendedAction;
          const scope = act === "remove" ? `(${dec?.targetScope ?? c.recommendedScope})` : "";
          return (
            <text
              key={`${c.category}:${c.skillId}`}
              bold={isActive}
              color={isActive ? "cyan" : dec?.selected ? "yellow" : "white"}
            >
              {`${isActive ? ">" : " "} ${mark} [${c.category.padEnd(10)}] ${c.skillName.slice(0, 22).padEnd(22)} ${act.padEnd(14)} ${scope.padEnd(9)} -${c.descriptionTokens}t`}
            </text>
          );
        })
      )}
    </box>
  );
}
