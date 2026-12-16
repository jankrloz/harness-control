import type { SkillRecord } from "@harness-control/core";
import type { SkillContentResponse } from "@harness-control/server";
import { daemonClient } from "@shared/api/daemon-client";
import { CopyableText } from "@shared/components/CopyableText";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { LinkTypeIcon } from "@shared/components/LinkTypeIcon";
import { ActionMenu } from "@shared/components/ui/action-menu";
import { navigateWithTransition } from "@shared/lib/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpCircle,
  Boxes,
  Check,
  ExternalLink,
  FileText,
  FolderGit2,
  FolderOpen,
  GitCompare,
  Globe,
  Layers,
  Trash2,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { SkillScopeBadges } from "./SkillScopeBadges";

const MarkdownViewer = lazy(() =>
  import("@shared/components/MarkdownViewer").then((m) => ({ default: m.MarkdownViewer })),
);

export interface SkillDetailViewProps {
  readonly skill: SkillRecord;
  readonly allSkills: readonly SkillRecord[];
  readonly onBack: () => void;
  readonly onSelectSkill: (skillId: string) => void;
  readonly onOpenUpgradeSkill: (skillId: string) => Promise<void>;
  readonly onOpenMigrateSkill: (skillId: string) => Promise<void>;
  readonly onOpenRemoveSkill: (
    skill: SkillRecord,
    overrideScope?: "all" | "global" | "project",
  ) => Promise<void>;
  readonly onOpenRemoveExposure: (skill: SkillRecord, exposurePath: string) => Promise<void>;
}

export function SkillDetailView({
  skill,
  allSkills,
  onBack,
  onSelectSkill,
  onOpenUpgradeSkill,
  onOpenMigrateSkill,
  onOpenRemoveSkill,
  onOpenRemoveExposure,
}: SkillDetailViewProps) {
  const [inspectorTab, setInspectorTab] = useState<"overview" | "markdown">("overview");
  const [skillContent, setSkillContent] = useState<SkillContentResponse | null>(null);
  const [contentLoading, setContentLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setContentLoading(true);
    void daemonClient
      .getSkillContent(skill.id)
      .then((res) => {
        if (!cancelled) setSkillContent(res);
      })
      .catch(() => {
        if (!cancelled) setSkillContent(null);
      })
      .finally(() => {
        if (!cancelled) setContentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [skill.id]);

  return (
    <section
      className="panel"
      aria-labelledby="detail-heading"
      style={{ display: "grid", gap: 14 }}
    >
      <div className="topbar" style={{ paddingBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="btn"
            onClick={() => navigateWithTransition(onBack, "list-heading")}
          >
            <ArrowLeft size={13} aria-hidden="true" />
            <span>Skills</span>
          </button>
          <div style={{ minWidth: 0 }}>
            <h1
              id="detail-heading"
              tabIndex={-1}
              className="detail-heading"
              style={{ margin: 0, fontSize: 18 }}
            >
              {skill.name}
            </h1>
            <div className="mono" style={{ color: "var(--muted)", fontSize: 12 }}>
              {skill.id}
            </div>
          </div>
        </div>
        <div className="toolbar">
          {skillContent?.skillsShUrl && (
            <a
              href={skillContent.skillsShUrl}
              target="_blank"
              rel="noreferrer"
              className="text-link"
            >
              <span>skills.sh</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
          <button type="button" className="btn" onClick={() => void onOpenUpgradeSkill(skill.id)}>
            <ArrowUpCircle size={13} aria-hidden="true" />
            <span>Upgrade</span>
          </button>
          {skill.provenance.owningManager !== "apm" && (
            <button type="button" className="btn" onClick={() => void onOpenMigrateSkill(skill.id)}>
              <Boxes size={13} aria-hidden="true" />
              <span>Migrate to APM</span>
            </button>
          )}
          <button
            type="button"
            className="btn danger"
            onClick={() => void onOpenRemoveSkill(skill)}
          >
            <Trash2 size={13} aria-hidden="true" />
            <span>Remove</span>
          </button>
        </div>
      </div>

      <div className="underline-tabs" role="tablist" aria-label="Inspector tabs">
        <button
          type="button"
          role="tab"
          aria-selected={inspectorTab === "overview"}
          className="underline-tab"
          onClick={() => setInspectorTab("overview")}
        >
          <Layers size={13} aria-hidden="true" />
          <span>Overview</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={inspectorTab === "markdown"}
          className="underline-tab"
          onClick={() => setInspectorTab("markdown")}
        >
          <FileText size={13} aria-hidden="true" />
          <span>SKILL.md</span>
        </button>
      </div>

      {inspectorTab === "overview" ? (
        <>
          <div style={{ color: "var(--muted)", fontSize: 12.5 }}>
            {skill.description || "No description provided in SKILL.md."}
          </div>

          <div>
            <div className="nav-group-label" style={{ padding: 0 }}>
              Token Breakdown
            </div>
            <div className="mono">
              desc: {skill.tokens.descriptionTokens} · fm: {skill.tokens.frontmatterTokens} · body:{" "}
              {skill.tokens.bodyTokens} · full: {skill.tokens.fullTokens}
            </div>
          </div>

          <div>
            <div className="nav-group-label" style={{ padding: 0 }}>
              Latest Activation
            </div>
            <div className="mono" style={{ color: "var(--muted)" }}>
              {skill.usage
                ? `${skill.usage.activationCount} session(s) · last ${
                    skill.usage.lastUsedAt
                      ? new Date(skill.usage.lastUsedAt).toLocaleString()
                      : "unknown"
                  } (${skill.usage.lastHarness ?? "unknown"})`
                : "No recent activations found in session logs"}
            </div>
          </div>

          {(skill.driftDetails || skill.duplicates) && (
            <div
              className="panel"
              style={{
                padding: 12,
                borderColor: "var(--warning, #d97706)",
                background: "color-mix(in srgb, var(--surface) 88%, #d97706 12%)",
                display: "grid",
                gap: 10,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <AlertTriangle size={14} aria-hidden="true" />
                  <strong>Drift &amp; Conflict Diagnostics</strong>
                  {skill.driftDetails?.reasons.map((r) => (
                    <span key={r} className="badge warn">
                      {r.replace(/-/g, " ")}
                    </span>
                  ))}
                  {skill.duplicates?.reasons.map((r) => (
                    <span key={`dup-${r}`} className="badge warn">
                      {r.replace(/-/g, " ")}
                    </span>
                  ))}
                </div>
                {skill.driftDetails?.hasGlobalAndProject && (
                  <button
                    type="button"
                    className="btn danger"
                    style={{ padding: "3px 8px", fontSize: 11 }}
                    onClick={() => void onOpenRemoveSkill(skill, "project")}
                  >
                    <Trash2 size={11} aria-hidden="true" />
                    <span>Remove Project Copies</span>
                  </button>
                )}
              </div>

              {skill.driftDetails && (
                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  {skill.driftDetails.summary} · Managers:{" "}
                  <span className="mono">{skill.driftDetails.managers.join(", ")}</span>
                </div>
              )}

              {skill.duplicates && skill.duplicates.siblingIds.length > 0 && (
                <div style={{ display: "grid", gap: 6, fontSize: 12 }}>
                  <div className="nav-group-label" style={{ padding: 0 }}>
                    Duplicate Siblings ({skill.duplicates.siblingIds.length})
                  </div>
                  {skill.duplicates.siblingIds.map((sibId, idx) => {
                    const sibling = allSkills.find((s) => s.id === sibId);
                    const sibName = sibling?.name ?? skill.duplicates?.siblingNames[idx] ?? sibId;
                    return (
                      <div
                        key={sibId}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "5px 8px",
                          borderRadius: 4,
                          background: "var(--bg)",
                        }}
                      >
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            flexWrap: "wrap",
                          }}
                        >
                          <strong>{sibName}</strong>
                          {sibling && (
                            <>
                              <span className="badge">{sibling.provenance.owningManager}</span>
                              <SkillScopeBadges skill={sibling} />
                            </>
                          )}
                        </span>
                        <ActionMenu
                          label={`Actions for ${sibId}`}
                          items={[
                            {
                              id: "inspect",
                              label: "Inspect skill",
                              icon: <FileText size={13} />,
                              onSelect: () => onSelectSkill(sibId),
                            },
                            ...(sibling
                              ? [
                                  {
                                    id: "remove",
                                    label: "Remove copy",
                                    icon: <Trash2 size={13} />,
                                    tone: "danger" as const,
                                    separatorBefore: true,
                                    onSelect: () => void onOpenRemoveSkill(sibling),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {skill.driftDetails &&
                skill.driftDetails.copies.length > 0 &&
                (() => {
                  const byPath = new Map<
                    string,
                    {
                      copy: NonNullable<SkillRecord["driftDetails"]>["copies"][number];
                      harnesses: string[];
                    }
                  >();
                  for (const c of skill.driftDetails.copies) {
                    const existing = byPath.get(c.path);
                    if (existing) {
                      if (!existing.harnesses.includes(c.harnessId)) {
                        existing.harnesses.push(c.harnessId);
                      }
                    } else {
                      byPath.set(c.path, { copy: c, harnesses: [c.harnessId] });
                    }
                  }
                  const uniqueCopies = Array.from(byPath.values());
                  const canRemoveScope =
                    (skill.driftDetails?.physicalCopies ?? 0) > 1 &&
                    ["apm", "npx-skills", "claude-plugin", "gemini-extension"].includes(
                      skill.provenance.owningManager,
                    );
                  return (
                    <div style={{ display: "grid", gap: 4 }}>
                      <div className="nav-group-label" style={{ padding: 0 }}>
                        Detected Copies ({uniqueCopies.length} path
                        {uniqueCopies.length === 1 ? "" : "s"} · {skill.driftDetails.copies.length}{" "}
                        exposures)
                      </div>
                      {uniqueCopies.map(({ copy, harnesses }) => (
                        <div
                          key={copy.path}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            fontSize: 11,
                            padding: "4px 6px",
                            borderRadius: 4,
                            background: "var(--bg)",
                          }}
                        >
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              minWidth: 0,
                              flexWrap: "wrap",
                            }}
                          >
                            {harnesses.slice(0, 3).map((hId) => (
                              <HarnessIcon key={hId} harnessId={hId} size={11} />
                            ))}
                            {harnesses.length > 3 && (
                              <span className="badge">+{harnesses.length - 3}</span>
                            )}
                            <span
                              className="badge"
                              title={
                                copy.scope === "global" ? "User / global scope" : "Project scope"
                              }
                            >
                              {copy.scope === "global" ? (
                                <Globe size={10} aria-hidden="true" />
                              ) : (
                                <FolderGit2 size={10} aria-hidden="true" />
                              )}
                            </span>
                            <span
                              className={`badge ${copy.linkType === "symlink-broken" ? "danger" : ""}`}
                              title={
                                copy.linkType === "physical-copy"
                                  ? "Physical copy"
                                  : copy.linkType === "symlink-broken"
                                    ? "Broken symlink"
                                    : "Healthy symlink"
                              }
                            >
                              <LinkTypeIcon linkType={copy.linkType} size={10} />
                            </span>
                            <span className={`badge ${copy.isUnmanaged ? "warn" : ""}`}>
                              {copy.manager ?? "unmanaged"}
                            </span>
                            {copy.differsFromGlobalManager && (
                              <span
                                className="badge warn"
                                title="Managed by a different CLI than the global copy"
                              >
                                diff mgr
                              </span>
                            )}
                            {copy.relativeToGlobal && (
                              <span
                                className={`badge ${
                                  copy.relativeToGlobal === "same"
                                    ? ""
                                    : copy.relativeToGlobal === "newer"
                                      ? "ok"
                                      : "warn"
                                }`}
                                title={`Relative to global copy: ${copy.relativeToGlobal}`}
                              >
                                {copy.relativeToGlobal === "same" ? (
                                  <Check size={10} aria-hidden="true" />
                                ) : copy.relativeToGlobal === "newer" ? (
                                  <ArrowUp size={10} aria-hidden="true" />
                                ) : copy.relativeToGlobal === "older" ? (
                                  <ArrowDown size={10} aria-hidden="true" />
                                ) : (
                                  <GitCompare size={10} aria-hidden="true" />
                                )}
                                <span>{copy.relativeToGlobal}</span>
                              </span>
                            )}
                            {copy.version && <span className="badge">v{copy.version}</span>}
                            {copy.modifiedAt && (
                              <span className="mono" style={{ color: "var(--muted)" }}>
                                {new Date(copy.modifiedAt).toLocaleDateString()}
                              </span>
                            )}
                            {copy.contentHash && (
                              <span className="mono" style={{ color: "var(--muted)" }}>
                                #{copy.contentHash.slice(0, 8)}
                              </span>
                            )}
                          </span>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 8,
                              minWidth: 0,
                            }}
                          >
                            <CopyableText text={copy.path} maxWidth={280} />
                            {canRemoveScope && (
                              <button
                                type="button"
                                className="btn danger"
                                style={{ padding: "2px 6px", fontSize: 10 }}
                                onClick={() => void onOpenRemoveExposure(skill, copy.path)}
                              >
                                <Trash2 size={10} aria-hidden="true" />
                                <span>Remove Scope</span>
                              </button>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}
            </div>
          )}

          <div>
            <div className="nav-group-label" style={{ padding: 0, marginBottom: 6 }}>
              Installed On ({skill.exposures.length})
            </div>
            {(["global", "project"] as const).map((scopeKey) => {
              const scopeItems = skill.exposures.filter((e) => e.scope === scopeKey);
              if (scopeItems.length === 0) return null;
              return (
                <div key={scopeKey} style={{ marginBottom: 10 }}>
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 11,
                      fontWeight: 600,
                      color: "var(--muted)",
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                      marginBottom: 4,
                    }}
                  >
                    {scopeKey === "global" ? (
                      <Globe size={11} aria-hidden="true" />
                    ) : (
                      <FolderGit2 size={11} aria-hidden="true" />
                    )}
                    <span>
                      {scopeKey === "global" ? "Global" : "Project"} ({scopeItems.length})
                    </span>
                  </div>
                  <div style={{ display: "grid", gap: 4 }}>
                    {scopeItems.map((exp, i) => {
                      const linkLabel =
                        exp.linkType === "physical-copy"
                          ? "copy"
                          : exp.linkType === "symlink-broken"
                            ? "broken"
                            : "symlink";
                      return (
                        <div
                          key={`${exp.harnessId}-${exp.path}-${i}`}
                          className="panel"
                          style={{
                            padding: "6px 10px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            flexWrap: "wrap",
                          }}
                        >
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <HarnessIcon harnessId={exp.harnessId} size={13} />
                            <strong style={{ fontSize: 12.5 }}>{exp.harnessId}</strong>
                            {exp.profile && <span className="badge">{exp.profile}</span>}
                            <span
                              className={`badge ${
                                exp.linkType === "symlink-broken"
                                  ? "danger"
                                  : exp.linkType === "physical-copy"
                                    ? "warn"
                                    : "ok"
                              }`}
                            >
                              <LinkTypeIcon linkType={exp.linkType} size={10} />
                              <span>{linkLabel}</span>
                            </span>
                          </span>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              minWidth: 0,
                            }}
                          >
                            <CopyableText text={exp.path} maxWidth={260} />
                            <button
                              type="button"
                              className="icon-ghost-btn"
                              title={`Open in Finder: ${exp.path}`}
                              aria-label={`Open in Finder: ${exp.path}`}
                              onClick={() => void daemonClient.revealPath(exp.path)}
                            >
                              <FolderOpen size={12} aria-hidden="true" />
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {skill.projectPaths.length > 0 && (
            <div>
              <div className="nav-group-label" style={{ padding: 0 }}>
                Projects ({skill.projectCount})
              </div>
              {skill.projectPaths.map((p) => (
                <div key={p} style={{ marginTop: 2 }}>
                  <CopyableText text={p} maxWidth="100%" />
                </div>
              ))}
            </div>
          )}

          <div className="toolbar">
            <button type="button" className="btn" onClick={() => void onOpenUpgradeSkill(skill.id)}>
              <ArrowUpCircle size={12} aria-hidden="true" />
              <span>Upgrade</span>
            </button>
            {skill.provenance.owningManager !== "apm" && (
              <button
                type="button"
                className="btn"
                onClick={() => void onOpenMigrateSkill(skill.id)}
              >
                <span>Migrate to APM</span>
              </button>
            )}
            <button
              type="button"
              className="btn danger"
              onClick={() => void onOpenRemoveSkill(skill)}
            >
              <Trash2 size={12} aria-hidden="true" />
              <span>Remove</span>
            </button>
          </div>
        </>
      ) : (
        <div>
          {contentLoading && <div className="skeleton-row" />}
          {!contentLoading && skillContent && (
            <>
              <div style={{ marginBottom: 8, fontSize: 11 }}>
                <CopyableText text={skillContent.skillFilePath} maxWidth="100%" />
              </div>
              <Suspense fallback={<div className="skeleton-row" />}>
                <MarkdownViewer content={skillContent.bodyRaw || skillContent.rawContent} />
              </Suspense>
            </>
          )}
          {!contentLoading && !skillContent && (
            <div style={{ color: "var(--muted)" }}>
              Could not load SKILL.md content for this skill.
            </div>
          )}
        </div>
      )}
    </section>
  );
}
