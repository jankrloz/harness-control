import type { SessionDetail } from "@harness-control/core";
import { daemonClient } from "@shared/api/daemon-client";
import { CopyableText } from "@shared/components/CopyableText";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { ArrowLeft, Copy, FolderOpen } from "lucide-react";
import { lazy, Suspense } from "react";

const MarkdownViewer = lazy(() =>
  import("@shared/components/MarkdownViewer").then((m) => ({ default: m.MarkdownViewer })),
);

export interface SessionDetailViewProps {
  readonly session: SessionDetail;
  readonly onBack: () => void;
  readonly onBanner: (msg: string) => void;
}

export function SessionDetailView({ session, onBack, onBanner }: SessionDetailViewProps) {
  return (
    <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
      <section className="panel" style={{ padding: 16, display: "grid", gap: 12 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <button type="button" className="btn" onClick={onBack}>
              <ArrowLeft size={13} aria-hidden="true" />
              <span>Sessions</span>
            </button>
            <HarnessIcon harnessId={session.harnessId} size={18} />
            <h2
              style={{
                margin: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={session.title}
            >
              {session.title}
            </h2>
          </div>
          <div className="toolbar">
            <button
              type="button"
              className="btn"
              onClick={() => {
                void navigator.clipboard.writeText(session.id);
                onBanner(`Copied session ID: ${session.id}`);
              }}
            >
              <Copy size={12} aria-hidden="true" />
              <span>Copy ID</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void navigator.clipboard.writeText(session.transcriptPath);
                onBanner("Copied transcript path.");
              }}
            >
              <Copy size={12} aria-hidden="true" />
              <span>Copy Path</span>
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                void daemonClient
                  .revealPath(session.transcriptPath)
                  .catch((err) =>
                    onBanner(
                      `Failed to open Finder: ${err instanceof Error ? err.message : String(err)}`,
                    ),
                  );
              }}
            >
              <FolderOpen size={13} aria-hidden="true" />
              <span>Open in Finder</span>
            </button>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            flexWrap: "wrap",
            fontSize: 12.5,
            color: "var(--muted)",
          }}
        >
          {session.projectFolder && <CopyableText text={session.projectFolder} maxWidth={340} />}
          <span>{new Date(session.updatedAt).toLocaleString()}</span>
          <span className="badge">{session.promptCount} prompts</span>
          {session.model && <span className="badge">{session.model}</span>}
          <span className="mono">{session.totalTokens.toLocaleString()} tokens</span>
          <span className="badge ok">${session.estimatedCostUsd.toFixed(4)}</span>
        </div>
      </section>

      <section className="chat-stream" aria-label="Session conversation">
        {session.messages.length === 0 ? (
          <div className="panel empty-state">
            No readable conversation messages in this transcript.
          </div>
        ) : (
          session.messages.map((m, idx) => (
            <article
              key={`${m.role}-${idx}`}
              className={`chat-turn ${m.role === "user" ? "user" : "assistant"}`}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 12,
                  color: "var(--muted)",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {m.role === "assistant" && (
                    <HarnessIcon harnessId={session.harnessId} size={13} />
                  )}
                  <strong style={{ color: "var(--text)" }}>
                    {m.role === "user" ? "You" : session.harnessId}
                  </strong>
                  {m.timestamp && <span>{new Date(m.timestamp).toLocaleString()}</span>}
                  {m.model && <span className="badge">{m.model}</span>}
                </span>
                {m.tokens !== undefined && (
                  <span className="mono">{m.tokens.toLocaleString()} tokens</span>
                )}
              </div>
              <Suspense fallback={<div className="skeleton-row" />}>
                <MarkdownViewer content={m.content} />
              </Suspense>
            </article>
          ))
        )}
      </section>
    </div>
  );
}
