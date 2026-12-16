import type {
  CleanupActionChoice,
  CleanupCandidate,
  CleanupCategory,
  CleanupPreviewResponse,
  CleanupQueueItem,
  RemoveTargetScope,
} from "@harness-control/core";
import { daemonClient } from "@shared/api/daemon-client";
import { FilterSelect } from "@shared/components/ui/filter-select";
import type { CleanupDecision, PreviewModalState } from "@shared/contracts/contracts";
import { cleanupKey } from "@shared/lib/format";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  GitCompare,
  Link2Off,
  Sparkles,
  Trash2,
} from "lucide-react";
import { type Dispatch, type SetStateAction, useState } from "react";

export interface CleanupPageProps {
  readonly cleanupCandidates: readonly CleanupCandidate[];
  readonly cleanupDecisions: Record<string, CleanupDecision>;
  readonly setCleanupDecisions: Dispatch<SetStateAction<Record<string, CleanupDecision>>>;
  readonly cleanupPreview: CleanupPreviewResponse | null;
  readonly cleanupQueue: readonly CleanupQueueItem[];
  readonly cleanupExecuting: boolean;
  readonly setCleanupExecuting: (executing: boolean) => void;
  readonly onOpenPreviewModal: (modal: PreviewModalState) => void;
  readonly onSelectSkill: (skillId: string) => void;
}

const CLEANUP_CATEGORIES = [
  {
    id: "duplicates",
    label: "Duplicates",
    icon: Copy,
    desc: "Cross-skill duplicates (identical content/name) and multi-copy installations",
  },
  {
    id: "drift",
    label: "Drift & Conflicts",
    icon: GitCompare,
    desc: "Divergent content hashes, multiple managers, or unmanaged copies",
  },
  {
    id: "unused",
    label: "Unused",
    icon: Clock,
    desc: "Skills with 0 activations found in session transcripts",
  },
  {
    id: "untracked",
    label: "Untracked",
    icon: AlertTriangle,
    desc: "Manual or git-clone skills outside APM / npx-skills / plugin CLIs",
  },
  {
    id: "broken",
    label: "Broken Links",
    icon: Link2Off,
    desc: "Dangling symlinks whose target directory no longer exists",
  },
  {
    id: "outdated",
    label: "Outdated",
    icon: Download,
    desc: "Skills with upstream updates available via manager CLI",
  },
] as const;

export function CleanupPage({
  cleanupCandidates,
  cleanupDecisions,
  setCleanupDecisions,
  cleanupPreview,
  cleanupQueue,
  cleanupExecuting,
  setCleanupExecuting,
  onOpenPreviewModal,
  onSelectSkill,
}: CleanupPageProps) {
  const [collapsedCleanupCats, setCollapsedCleanupCats] = useState<Set<CleanupCategory>>(
    () => new Set(),
  );

  return (
    <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
      <section
        className="panel"
        style={{
          padding: 14,
          display: "grid",
          gap: 10,
          borderColor: "var(--accent)",
          minWidth: 0,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "grid", gap: 4 }}>
            <h2 style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={16} aria-hidden="true" />
              <span>Cleanup Queue &amp; Expected Impact</span>
            </h2>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              {cleanupPreview ? (
                <>
                  <strong>{cleanupPreview.impact.removeCount}</strong> to remove ·{" "}
                  <strong>{cleanupPreview.impact.byCategorySelected.duplicates}</strong> duplicates
                  · <strong>{cleanupPreview.impact.byCategorySelected.drift}</strong> drift ·{" "}
                  <strong>{cleanupPreview.impact.byCategorySelected.unused}</strong> unused ·{" "}
                  <strong>{cleanupPreview.impact.byCategorySelected.untracked}</strong> untracked ·{" "}
                  <strong style={{ color: "var(--ok)" }}>
                    -{cleanupPreview.impact.tokensSavedDesc.toLocaleString()} desc (-
                    {cleanupPreview.impact.tokensSavedDescPct}%)
                  </strong>{" "}
                  /{" "}
                  <strong style={{ color: "var(--ok)" }}>
                    -{cleanupPreview.impact.tokensSavedFull.toLocaleString()} full (-
                    {cleanupPreview.impact.tokensSavedFullPct}%)
                  </strong>
                </>
              ) : (
                "Select candidates below to compute expected token savings and manager CLI queue."
              )}
            </div>
          </div>
          <div className="toolbar">
            <button
              type="button"
              className="btn"
              onClick={() =>
                setCleanupDecisions((prev) => {
                  const next = { ...prev };
                  for (const key of Object.keys(next)) {
                    next[key] = { ...next[key]!, selected: false };
                  }
                  return next;
                })
              }
            >
              Clear Queue
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={cleanupExecuting || !cleanupPreview || cleanupPreview.commands.length === 0}
              onClick={() => {
                if (!cleanupPreview) return;
                onOpenPreviewModal({
                  preview: {
                    action: "remove",
                    summary: cleanupPreview.summary,
                    targetSkillIds: cleanupQueue.map((q) => q.skillId),
                    commands: cleanupPreview.commands,
                    pathChanges: cleanupPreview.pathChanges,
                    warnings: cleanupPreview.warnings,
                  },
                  execute: async () => {
                    setCleanupExecuting(true);
                    try {
                      const res = await daemonClient.executeCleanup(cleanupQueue);
                      return {
                        action: "remove",
                        success: res.success,
                        preview: {
                          action: "remove",
                          summary: res.preview.summary,
                          targetSkillIds: cleanupQueue.map((q) => q.skillId),
                          commands: res.preview.commands,
                          pathChanges: res.preview.pathChanges,
                          warnings: res.preview.warnings,
                        },
                        executedCommands: res.executedCommands,
                        errors: res.errors,
                      };
                    } finally {
                      setCleanupExecuting(false);
                    }
                  },
                });
              }}
            >
              <Trash2 size={12} aria-hidden="true" />
              <span>
                Execute Queue ({cleanupPreview?.commands.length ?? 0} cmd
                {cleanupPreview?.commands.length === 1 ? "" : "s"})
              </span>
            </button>
          </div>
        </div>

        {cleanupPreview && cleanupPreview.commands.length > 0 && (
          <pre style={{ maxHeight: 140, overflow: "auto", maxWidth: "100%" }}>
            {cleanupPreview.commands
              .map((c) => `$ ${c.command} ${c.args.join(" ")}${c.cwd ? ` (cwd: ${c.cwd})` : ""}`)
              .join("\n")}
          </pre>
        )}
        {cleanupPreview && cleanupPreview.warnings.length > 0 && (
          <div className="badge warn" style={{ whiteSpace: "normal", wordBreak: "break-word" }}>
            {cleanupPreview.warnings.slice(0, 3).join(" · ")}
            {cleanupPreview.warnings.length > 3
              ? ` (+${cleanupPreview.warnings.length - 3} more)`
              : ""}
          </div>
        )}
      </section>

      {CLEANUP_CATEGORIES.map((cat) => {
        const items = cleanupCandidates.filter((c) => c.category === cat.id);
        const isCollapsed = collapsedCleanupCats.has(cat.id);
        const Icon = cat.icon;
        const selectedInCat = items.filter((c) => cleanupDecisions[cleanupKey(c)]?.selected).length;
        return (
          <section key={cat.id} className="panel" style={{ minWidth: 0 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                className="source-group-toggle"
                style={{ flex: 1 }}
                aria-expanded={!isCollapsed}
                onClick={() =>
                  setCollapsedCleanupCats((prev) => {
                    const next = new Set(prev);
                    if (next.has(cat.id)) next.delete(cat.id);
                    else next.add(cat.id);
                    return next;
                  })
                }
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  {isCollapsed ? (
                    <ChevronRight size={14} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={14} aria-hidden="true" />
                  )}
                  <Icon size={14} aria-hidden="true" />
                  <strong>{cat.label}</strong>
                  <span className="badge">
                    {selectedInCat}/{items.length}
                  </span>
                </span>
                <span style={{ fontSize: 11, color: "var(--muted)", fontWeight: 400 }}>
                  {cat.desc}
                </span>
              </button>
              {items.length > 0 && (
                <div className="toolbar">
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setCleanupDecisions((prev) => {
                        const next = { ...prev };
                        for (const c of items) {
                          const k = cleanupKey(c);
                          const cur = next[k] ?? {
                            selected: false,
                            action: c.recommendedAction,
                            targetScope: c.recommendedScope,
                          };
                          next[k] = {
                            ...cur,
                            selected: cur.action !== "skip",
                          };
                        }
                        return next;
                      })
                    }
                  >
                    Select Actionable
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setCleanupDecisions((prev) => {
                        const next = { ...prev };
                        for (const c of items) {
                          const k = cleanupKey(c);
                          if (next[k]) next[k] = { ...next[k], selected: false };
                        }
                        return next;
                      })
                    }
                  >
                    Deselect
                  </button>
                </div>
              )}
            </div>

            {!isCollapsed && (
              <div style={{ marginTop: 10 }}>
                {items.length === 0 ? (
                  <div style={{ color: "var(--muted)", fontSize: 12 }}>
                    No {cat.label.toLowerCase()} issues found.
                  </div>
                ) : (
                  <div className="table-wrapper" tabIndex={0}>
                    <table>
                      <thead>
                        <tr>
                          <th scope="col" style={{ width: 32 }}>
                            Use
                          </th>
                          <th scope="col">Skill</th>
                          <th scope="col">Reason</th>
                          <th scope="col">Manager</th>
                          <th scope="col">Tokens</th>
                          <th scope="col">Action</th>
                          <th scope="col">Scope</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((c) => {
                          const key = cleanupKey(c);
                          const dec = cleanupDecisions[key] ?? {
                            selected: false,
                            action: c.recommendedAction,
                            targetScope: c.recommendedScope,
                          };
                          return (
                            <tr key={key}>
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${c.skillName} for ${cat.label}`}
                                  checked={dec.selected}
                                  onChange={(e) =>
                                    setCleanupDecisions((prev) => ({
                                      ...prev,
                                      [key]: { ...dec, selected: e.target.checked },
                                    }))
                                  }
                                />
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="text-link"
                                  style={{ fontWeight: 600 }}
                                  onClick={() => onSelectSkill(c.skillId)}
                                >
                                  {c.skillName}
                                </button>
                              </td>
                              <td style={{ fontSize: 12, color: "var(--muted)" }}>{c.reason}</td>
                              <td>
                                <span className="badge">{c.owningManager}</span>
                              </td>
                              <td className="mono num">
                                {c.descriptionTokens} / {c.fullTokens}
                              </td>
                              <td>
                                <FilterSelect
                                  ariaLabel={`Action for ${c.skillName}`}
                                  value={dec.action}
                                  onValueChange={(v) => {
                                    const action = v as CleanupActionChoice;
                                    setCleanupDecisions((prev) => ({
                                      ...prev,
                                      [key]: {
                                        ...dec,
                                        action,
                                        selected: action !== "skip",
                                      },
                                    }));
                                  }}
                                  options={[
                                    {
                                      value: "remove",
                                      label: "Remove (CLI)",
                                      disabled: !c.canCliRemove,
                                    },
                                    {
                                      value: "migrate-to-apm",
                                      label: "Migrate to APM",
                                      disabled: !c.canCliMigrate,
                                    },
                                    {
                                      value: "upgrade",
                                      label: "Upgrade (CLI)",
                                      disabled: !c.canCliUpgrade,
                                    },
                                    { value: "skip", label: "Skip" },
                                  ]}
                                />
                              </td>
                              <td>
                                {dec.action === "remove" ? (
                                  <FilterSelect
                                    ariaLabel={`Scope for ${c.skillName}`}
                                    value={dec.targetScope}
                                    onValueChange={(v) => {
                                      const targetScope = v as RemoveTargetScope;
                                      setCleanupDecisions((prev) => ({
                                        ...prev,
                                        [key]: { ...dec, targetScope },
                                      }));
                                    }}
                                    options={[
                                      { value: "all", label: "Both (User + Projects)" },
                                      ...(c.hasGlobal
                                        ? [{ value: "global", label: "User / Global" }]
                                        : []),
                                      ...(c.projectPaths.length > 0
                                        ? [{ value: "project", label: "Projects only" }]
                                        : []),
                                    ]}
                                  />
                                ) : (
                                  <span style={{ color: "var(--muted)", fontSize: 11 }}>—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
