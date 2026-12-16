import type { SessionDetail, SessionSummary } from "@harness-control/core";
import { daemonClient } from "@shared/api/daemon-client";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { ActionMenu } from "@shared/components/ui/action-menu";
import { FilterSelect } from "@shared/components/ui/filter-select";
import { formatRelativeTime } from "@shared/lib/format";
import { Copy, FileText, FolderGit2, FolderOpen } from "lucide-react";
import { useState } from "react";
import { SessionDetailView } from "./SessionDetailView";

export interface SessionsPageProps {
  readonly sessionsData: readonly SessionSummary[];
  readonly selectedSessionDetail: SessionDetail | null;
  readonly sessionDetailLoading: boolean;
  readonly onSelectSessionDetail: (detail: SessionDetail | null) => void;
  readonly onSetSessionDetailLoading: (loading: boolean) => void;
  readonly onBanner: (msg: string) => void;
}

export function SessionsPage({
  sessionsData,
  selectedSessionDetail,
  sessionDetailLoading,
  onSelectSessionDetail,
  onSetSessionDetailLoading,
  onBanner,
}: SessionsPageProps) {
  const [sessionSearch, setSessionSearch] = useState("");
  const [sessionHarnessFilter, setSessionHarnessFilter] = useState<string>("all");
  const [sessionGroupBy, setSessionGroupBy] = useState<"time" | "project">("time");
  const [sessionSortBy, setSessionSortBy] = useState<"newest" | "oldest" | "title" | "messages">(
    "newest",
  );

  const openSession = (s: SessionSummary) => {
    onSetSessionDetailLoading(true);
    void daemonClient
      .getSessionDetail(s.transcriptPath, s.harnessId)
      .then(onSelectSessionDetail)
      .finally(() => onSetSessionDetailLoading(false));
  };

  if (selectedSessionDetail) {
    return (
      <SessionDetailView
        session={selectedSessionDetail}
        onBack={() => onSelectSessionDetail(null)}
        onBanner={onBanner}
      />
    );
  }

  const filteredSessions = sessionsData
    .filter((s) => {
      if (sessionHarnessFilter !== "all" && s.harnessId !== sessionHarnessFilter) {
        return false;
      }
      const q = sessionSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        (s.projectFolder?.toLowerCase().includes(q) ?? false) ||
        (s.model?.toLowerCase().includes(q) ?? false) ||
        s.id.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      switch (sessionSortBy) {
        case "oldest":
          return Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
        case "title":
          return a.title.localeCompare(b.title);
        case "messages":
          return b.messageCount - a.messageCount;
        case "newest":
        default:
          return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      }
    });

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const yesterdayMs = todayMs - 86_400_000;
  const weekMs = todayMs - 7 * 86_400_000;
  const groups = new Map<string, SessionSummary[]>();
  for (const s of filteredSessions) {
    let key = "Earlier";
    if (sessionGroupBy === "project") {
      key = s.projectFolder ?? "Unknown workspace";
    } else {
      const t = Date.parse(s.updatedAt);
      key =
        t >= todayMs
          ? "Today"
          : t >= yesterdayMs
            ? "Yesterday"
            : t >= weekMs
              ? "This week"
              : "Earlier";
    }
    const list = groups.get(key) ?? [];
    list.push(s);
    groups.set(key, list);
  }

  return (
    <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
      <div className="filter-panel">
        <div className="filter-row">
          <div className="filter-group" style={{ flex: 1 }}>
            <input
              type="search"
              aria-label="Search sessions"
              placeholder="Search titles, folders, or session IDs..."
              value={sessionSearch}
              onChange={(e) => setSessionSearch(e.target.value)}
              style={{ minWidth: 260, flex: "1 1 260px", maxWidth: 420 }}
            />
            <FilterSelect
              ariaLabel="Filter sessions by harness"
              value={sessionHarnessFilter}
              onValueChange={setSessionHarnessFilter}
              options={[
                { value: "all", label: "All Harnesses" },
                ...Array.from(new Set(sessionsData.map((s) => s.harnessId)))
                  .sort()
                  .map((h) => ({ value: h, label: h })),
              ]}
            />
          </div>
          <div className="filter-group">
            <span className="filter-group-label">Sort</span>
            <FilterSelect
              ariaLabel="Sort sessions"
              value={sessionSortBy}
              onValueChange={(v) =>
                setSessionSortBy(v as "newest" | "oldest" | "title" | "messages")
              }
              options={[
                { value: "newest", label: "Newest first" },
                { value: "oldest", label: "Oldest first" },
                { value: "title", label: "Title (A–Z)" },
                { value: "messages", label: "Most messages" },
              ]}
            />
            <span className="filter-group-label">Group</span>
            <div className="chip-group" role="group" aria-label="Group sessions">
              <button
                type="button"
                className={`btn ${sessionGroupBy === "time" ? "active-chip" : ""}`}
                onClick={() => setSessionGroupBy("time")}
              >
                By time
              </button>
              <button
                type="button"
                className={`btn ${sessionGroupBy === "project" ? "active-chip" : ""}`}
                onClick={() => setSessionGroupBy("project")}
              >
                By project
              </button>
            </div>
          </div>
        </div>
      </div>

      {sessionDetailLoading && (
        <div className="panel" aria-busy="true">
          <div className="skeleton-row" />
        </div>
      )}

      {filteredSessions.length === 0 ? (
        <div className="panel empty-state">No sessions found.</div>
      ) : (
        Array.from(groups.entries()).map(([groupLabel, items]) => (
          <section key={groupLabel} style={{ display: "grid", gap: 8 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "0 4px",
              }}
            >
              <span className="filter-group-label">{groupLabel}</span>
              <span className="count-pill">{items.length}</span>
            </div>
            <div className="session-list">
              {items.map((s) => (
                <div
                  key={s.id}
                  className="session-row"
                  role="button"
                  tabIndex={0}
                  onClick={() => openSession(s)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openSession(s);
                    }
                  }}
                >
                  <div className="session-row-main">
                    <span style={{ marginTop: 2, flexShrink: 0 }}>
                      <HarnessIcon harnessId={s.harnessId} size={16} />
                    </span>
                    <div style={{ minWidth: 0, display: "grid", gap: 2 }}>
                      <strong
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {s.title}
                      </strong>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          flexWrap: "wrap",
                          color: "var(--muted)",
                          fontSize: 12,
                        }}
                      >
                        {s.projectFolder && (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                            }}
                            title={s.projectFolder}
                          >
                            <FolderGit2 size={11} aria-hidden="true" />
                            <span>{s.projectFolder.split("/").pop()}</span>
                          </span>
                        )}
                        <span className="mono">{s.id.slice(0, 8)}</span>
                        {s.model && <span className="badge">{s.model}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="session-row-meta" onClick={(e) => e.stopPropagation()}>
                    <span
                      className="mono"
                      style={{ color: "var(--muted)", minWidth: 74, textAlign: "right" }}
                      title={new Date(s.updatedAt).toLocaleString()}
                    >
                      {formatRelativeTime(s.updatedAt)}
                    </span>
                    <ActionMenu
                      label={`Actions for ${s.title}`}
                      items={[
                        {
                          id: "open",
                          label: "Open conversation",
                          icon: <FileText size={13} />,
                          onSelect: () => openSession(s),
                        },
                        {
                          id: "copy-id",
                          label: "Copy session ID",
                          icon: <Copy size={13} />,
                          onSelect: () => {
                            void navigator.clipboard.writeText(s.id);
                            onBanner(`Copied session ID: ${s.id}`);
                          },
                        },
                        {
                          id: "copy-path",
                          label: "Copy transcript path",
                          icon: <Copy size={13} />,
                          onSelect: () => {
                            void navigator.clipboard.writeText(s.transcriptPath);
                            onBanner("Copied transcript path.");
                          },
                        },
                        {
                          id: "reveal",
                          label: "Open in Finder",
                          icon: <FolderOpen size={13} />,
                          separatorBefore: true,
                          onSelect: () => void daemonClient.revealPath(s.transcriptPath),
                        },
                      ]}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
