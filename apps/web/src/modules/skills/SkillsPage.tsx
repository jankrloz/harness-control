import type { SkillRecord } from "@harness-control/core";
import type { InventoryResponse } from "@harness-control/server";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { SortIcon } from "@shared/components/SortIcon";
import { SourceIcon } from "@shared/components/SourceIcon";
import { ActionMenu } from "@shared/components/ui/action-menu";
import { ContextMenuPortal, useContextMenu } from "@shared/components/ui/context-menu";
import { FilterSelect } from "@shared/components/ui/filter-select";
import { daemonClient } from "@shared/api/daemon-client";
import type { HealthFilter, SortColumn, SortDirection } from "@shared/contracts/contracts";
import { navigateWithTransition } from "@shared/lib/navigation";
import { collator } from "@shared/lib/utils";
import {
  ArrowUpCircle,
  Boxes,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FileText,
  FolderGit2,
  GitCompare,
  Globe,
  Layers,
  Link2Off,
  Trash2,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { SkillDetailView } from "./SkillDetailView";
import { SkillScopeBadges } from "./SkillScopeBadges";

export interface SkillsPageProps {
  readonly data: InventoryResponse;
  readonly filteredSkills: readonly SkillRecord[];
  readonly pagedSkills: readonly SkillRecord[];
  readonly selectedSkill: SkillRecord | null;
  readonly search: string;
  readonly onSearchChange: (search: string) => void;
  readonly managerFilter: string;
  readonly onManagerFilterChange: (manager: string) => void;
  readonly authorFilter: string;
  readonly onAuthorFilterChange: (author: string) => void;
  readonly authorList: readonly string[];
  readonly profileFilter: string;
  readonly onProfileFilterChange: (profile: string) => void;
  readonly profileList: readonly string[];
  readonly scopeFilter: "all" | "global" | "project";
  readonly onScopeFilterChange: (scope: "all" | "global" | "project") => void;
  readonly healthFilter: HealthFilter;
  readonly onHealthFilterChange: (health: HealthFilter) => void;
  readonly sortCol: SortColumn;
  readonly sortDir: SortDirection;
  readonly onToggleSort: (col: SortColumn) => void;
  readonly layoutMode: "list" | "cards";
  readonly pageSize: number;
  readonly safePage: number;
  readonly pageCount: number;
  readonly showAll: boolean;
  readonly onPageChange: (updater: (prev: number) => number) => void;
  readonly onResetPage: () => void;
  readonly onToggleShowAll: () => void;
  readonly onResetFilters: () => void;
  readonly brokenCount: number;
  readonly driftCount: number;
  readonly duplicatesCount: number;
  readonly unusedCount: number;
  readonly updatesCount: number;
  readonly onSelectSkill: (skillId: string | null) => void;
  readonly onOpenUpgrade: (scope: "all" | "author" | "skill", value?: string) => Promise<void>;
  readonly onOpenMigrate: (skillIds: readonly string[]) => Promise<void>;
  readonly onOpenRemoveSkill: (
    skill: SkillRecord,
    overrideScope?: "all" | "global" | "project",
  ) => Promise<void>;
  readonly onOpenRemoveExposure: (skill: SkillRecord, exposurePath: string) => Promise<void>;
  readonly onOpenRemoveSource: (author: string) => Promise<void>;
}

export function SkillsPage({
  data,
  filteredSkills,
  pagedSkills,
  selectedSkill,
  search,
  onSearchChange,
  managerFilter,
  onManagerFilterChange,
  authorFilter,
  onAuthorFilterChange,
  authorList,
  profileFilter,
  onProfileFilterChange,
  profileList,
  scopeFilter,
  onScopeFilterChange,
  healthFilter,
  onHealthFilterChange,
  sortCol,
  sortDir,
  onToggleSort,
  layoutMode,
  pageSize,
  safePage,
  pageCount,
  showAll,
  onPageChange,
  onResetPage,
  onToggleShowAll,
  onResetFilters,
  brokenCount,
  driftCount,
  duplicatesCount,
  unusedCount,
  updatesCount,
  onSelectSkill,
  onOpenUpgrade,
  onOpenMigrate,
  onOpenRemoveSkill,
  onOpenRemoveExposure,
  onOpenRemoveSource,
}: SkillsPageProps) {
  const [groupBy, setGroupBy] = useState<"none" | "source" | "manager" | "harness">("none");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const { menu: contextMenu, openContextMenu, closeContextMenu } = useContextMenu();
  const searchId = useId();
  const invCaptionId = useId();

  const buildSkillContextItems = (skill: SkillRecord) => {
    const firstPath = skill.exposures[0]?.path;
    return [
      {
        id: "inspect",
        label: "Inspect",
        icon: <FileText size={13} />,
        onSelect: () => onSelectSkill(skill.id),
      },
      {
        id: "upgrade",
        label: "Upgrade",
        icon: <ArrowUpCircle size={13} />,
        onSelect: () => void onOpenUpgrade("skill", skill.id),
      },
      {
        id: "copy-id",
        label: "Copy Skill ID",
        icon: <Copy size={13} />,
        onSelect: () => void navigator.clipboard?.writeText(skill.id),
      },
      ...(firstPath
        ? [
            {
              id: "reveal",
              label: "Reveal in Finder",
              icon: <FolderGit2 size={13} />,
              onSelect: () => void daemonClient.revealPath(firstPath),
            },
          ]
        : []),
      ...(skill.provenance.owningManager !== "apm"
        ? [
            {
              id: "migrate",
              label: "Migrate to APM",
              icon: <Boxes size={13} />,
              onSelect: () => void onOpenMigrate([skill.id]),
            },
          ]
        : []),
      {
        id: "remove",
        label: "Remove",
        icon: <Trash2 size={13} />,
        tone: "danger" as const,
        separatorBefore: true,
        onSelect: () => void onOpenRemoveSkill(skill),
      },
    ];
  };

  const groupedSkills = useMemo(() => {
    if (groupBy === "none") return null;
    const map = new Map<string, SkillRecord[]>();
    for (const s of filteredSkills) {
      let keys: string[];
      if (groupBy === "source") keys = [s.provenance.author || "unknown"];
      else if (groupBy === "manager") keys = [s.provenance.owningManager];
      else {
        const hs = Array.from(new Set(s.exposures.map((e) => e.harnessId)));
        keys = hs.length > 0 ? hs : ["unexposed"];
      }
      for (const k of keys) {
        const arr = map.get(k) ?? [];
        arr.push(s);
        map.set(k, arr);
      }
    }
    return Array.from(map.entries()).sort((a, b) => collator.compare(a[0], b[0]));
  }, [filteredSkills, groupBy]);

  const renderSkillCard = (skill: SkillRecord) => {
    const uniqueHarnesses = Array.from(new Set(skill.exposures.map((e) => e.harnessId)));
    return (
      <article
        key={skill.id}
        className="discover-card"
        style={{ cursor: "pointer" }}
        onClick={() => onSelectSkill(skill.id)}
        onContextMenu={(e) => openContextMenu(e, buildSkillContextItems(skill))}
      >
        <div className="discover-card-head">
          <div>
            <strong style={{ fontSize: 13.5 }}>{skill.name}</strong>
            <div
              className="mono"
              style={{
                color: "var(--muted)",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <SourceIcon
                manager={skill.provenance.owningManager}
                sourceRepo={skill.provenance.sourceRepo}
                sourceName={skill.provenance.author}
                size={11}
              />
              <span>{skill.provenance.author}</span>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
            <SkillScopeBadges skill={skill} />
            <span className="badge">{skill.provenance.owningManager}</span>
          </div>
        </div>

        <div style={{ color: "var(--muted)", fontSize: 12 }}>
          {(skill.description || "No description").slice(0, 110)}
          {skill.description && skill.description.length > 110 ? "…" : ""}
        </div>

        <div className="harness-icons-row">
          {uniqueHarnesses.slice(0, 6).map((h) => (
            <span key={h} className="harness-icon-chip" title={h}>
              <HarnessIcon harnessId={h} size={12} />
            </span>
          ))}
          {uniqueHarnesses.length > 6 && (
            <span className="badge">+{uniqueHarnesses.length - 6}</span>
          )}
        </div>

        <div className="discover-card-foot" onClick={(e) => e.stopPropagation()}>
          <span className="mono" style={{ color: "var(--muted)" }}>
            d:{skill.tokens.descriptionTokens} · f:{skill.tokens.fullTokens}
          </span>
          <div className="toolbar">
            <button
              type="button"
              className="btn"
              onClick={() => void onOpenUpgrade("skill", skill.id)}
            >
              <ArrowUpCircle size={12} aria-hidden="true" />
              <span>Upgrade</span>
            </button>
            <button
              type="button"
              className="btn danger"
              aria-label={`Remove ${skill.name}`}
              onClick={() => void onOpenRemoveSkill(skill)}
            >
              <Trash2 size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      <div
        className={selectedSkill ? "spa-view inactive" : "spa-view"}
        aria-hidden={Boolean(selectedSkill)}
        inert={Boolean(selectedSkill)}
      >
        <div className="filter-panel">
          <div className="filter-row">
            <div className="filter-group" style={{ flex: 1, minWidth: 280 }}>
              <label htmlFor={searchId} className="visually-hidden">
                Filter skills by name, author, or description
              </label>
              <input
                id={searchId}
                type="search"
                placeholder="Search skills, sources, descriptions..."
                value={search}
                onChange={(e) => {
                  onSearchChange(e.target.value);
                  onResetPage();
                }}
                style={{ minWidth: 240, flex: "1 1 240px", maxWidth: 340 }}
              />

              <span className="filter-group-label">Facets</span>
              <FilterSelect
                ariaLabel="Filter by package manager"
                value={managerFilter}
                onValueChange={(v) => {
                  onManagerFilterChange(v);
                  onResetPage();
                }}
                options={[
                  { value: "all", label: "All Managers" },
                  { value: "apm", label: "APM" },
                  { value: "npx-skills", label: "npx skills" },
                  { value: "claude-plugin", label: "Claude Plugin" },
                  { value: "antigravity-plugin", label: "Antigravity Plugin" },
                  { value: "gemini-extension", label: "Gemini Extension" },
                  { value: "git-clone", label: "git clone" },
                  { value: "manual", label: "manual" },
                ]}
              />

              <FilterSelect
                ariaLabel="Filter by source"
                value={authorFilter}
                onValueChange={(v) => {
                  onAuthorFilterChange(v);
                  onResetPage();
                }}
                className="max-w-[190px]"
                options={[
                  { value: "all", label: "All Sources" },
                  ...authorList.map((a) => ({ value: a, label: a })),
                ]}
              />

              <FilterSelect
                ariaLabel="Filter by profile"
                value={profileFilter}
                onValueChange={(v) => {
                  onProfileFilterChange(v);
                  onResetPage();
                }}
                options={[
                  { value: "all", label: "All Profiles" },
                  ...profileList.map((p) => ({ value: p, label: `@${p}` })),
                ]}
              />

              <FilterSelect
                ariaLabel="Group skills by"
                value={groupBy}
                onValueChange={(v) => {
                  setGroupBy(v as "none" | "source" | "manager" | "harness");
                  setCollapsedGroups(new Set());
                }}
                options={[
                  { value: "none", label: "Group: None" },
                  { value: "source", label: "Group: Source" },
                  { value: "manager", label: "Group: Manager" },
                  { value: "harness", label: "Group: Harness" },
                ]}
              />
            </div>

            <div className="filter-group">
              <span className="filter-group-label">Scope</span>
              <div className="chip-group" role="group" aria-label="Scope filters">
                {(
                  [
                    { id: "all", label: "All Scope", icon: Layers },
                    { id: "global", label: "Global", icon: Globe },
                    { id: "project", label: "Project", icon: FolderGit2 },
                  ] as const
                ).map((sc) => {
                  const Icon = sc.icon;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      className={`btn ${scopeFilter === sc.id ? "active-chip" : ""}`}
                      aria-pressed={scopeFilter === sc.id}
                      onClick={() => {
                        onScopeFilterChange(sc.id);
                        onResetPage();
                      }}
                    >
                      <Icon size={12} aria-hidden="true" />
                      <span>{sc.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="filter-row">
            <div className="filter-group" style={{ flex: 1 }}>
              <span className="filter-group-label">Health &amp; Status</span>
              <div
                className="underline-tabs"
                role="group"
                aria-label="Status filters"
                style={{ borderBottom: 0 }}
              >
                <button
                  type="button"
                  className="underline-tab"
                  aria-pressed={healthFilter === "all"}
                  onClick={() => {
                    onHealthFilterChange("all");
                    onResetPage();
                  }}
                >
                  <Layers size={13} aria-hidden="true" />
                  <span>All</span>
                  <span className="count-pill">{data.snapshot.skills.length}</span>
                </button>
                <button
                  type="button"
                  className="underline-tab"
                  aria-pressed={healthFilter === "broken"}
                  onClick={() => {
                    onHealthFilterChange("broken");
                    onResetPage();
                  }}
                >
                  <Link2Off size={13} aria-hidden="true" />
                  <span>Broken</span>
                  <span className="count-pill">{brokenCount}</span>
                </button>
                <button
                  type="button"
                  className="underline-tab"
                  aria-pressed={healthFilter === "drift"}
                  onClick={() => {
                    onHealthFilterChange("drift");
                    onResetPage();
                  }}
                >
                  <GitCompare size={13} aria-hidden="true" />
                  <span>Drift</span>
                  <span className="count-pill">{driftCount}</span>
                </button>
                <button
                  type="button"
                  className="underline-tab"
                  aria-pressed={healthFilter === "duplicates"}
                  onClick={() => {
                    onHealthFilterChange("duplicates");
                    onResetPage();
                  }}
                >
                  <Copy size={13} aria-hidden="true" />
                  <span>Duplicates</span>
                  <span className="count-pill">{duplicatesCount}</span>
                </button>
                <button
                  type="button"
                  className="underline-tab"
                  aria-pressed={healthFilter === "unused"}
                  onClick={() => {
                    onHealthFilterChange("unused");
                    onResetPage();
                  }}
                >
                  <Clock size={13} aria-hidden="true" />
                  <span>Unused</span>
                  <span className="count-pill">{unusedCount}</span>
                </button>
                <button
                  type="button"
                  className="underline-tab"
                  aria-pressed={healthFilter === "updates"}
                  onClick={() => {
                    onHealthFilterChange("updates");
                    onResetPage();
                  }}
                >
                  <Download size={13} aria-hidden="true" />
                  <span>Updates</span>
                  <span className="count-pill">{updatesCount}</span>
                </button>
              </div>
            </div>
            {authorFilter !== "all" && (
              <div className="toolbar">
                <button
                  type="button"
                  className="btn"
                  onClick={() => void onOpenUpgrade("author", authorFilter)}
                >
                  <ArrowUpCircle size={12} aria-hidden="true" />
                  <span>Upgrade Source</span>
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => void onOpenRemoveSource(authorFilter)}
                >
                  <Trash2 size={12} aria-hidden="true" />
                  <span>Remove Source</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {healthFilter === "duplicates" && filteredSkills.length > 0 && (
          <div
            className="panel"
            style={{
              padding: "10px 14px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              borderColor: "var(--warning, #d97706)",
            }}
          >
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12 }}>
              <Copy size={14} aria-hidden="true" />
              <span>
                <strong>
                  {filteredSkills.filter((s) => (s.duplicates?.siblingIds.length ?? 0) > 0).length}
                </strong>{" "}
                cross-skill duplicate(s) ·{" "}
                <strong>
                  {filteredSkills.filter((s) => (s.duplicates?.physicalCopies ?? 0) > 1).length}
                </strong>{" "}
                multi-copy skill(s)
              </span>
            </div>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>
              Click any skill to inspect duplicate siblings or remove extra copies via manager CLI.
            </span>
          </div>
        )}

        {filteredSkills.length === 0 ? (
          <div className="panel empty-state">
            <div>No skills match the current filters.</div>
            <button type="button" className="btn" onClick={onResetFilters}>
              Reset filters
            </button>
          </div>
        ) : groupedSkills ? (
          <div style={{ display: "grid", gap: 10 }}>
            {groupedSkills.map(([groupKey, groupItems]) => {
              const isCollapsed = collapsedGroups.has(groupKey);
              const sample = groupItems[0];
              return (
                <section key={groupKey} className="panel">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      className="source-group-toggle"
                      style={{ flex: 1 }}
                      aria-expanded={!isCollapsed}
                      onClick={() =>
                        setCollapsedGroups((prev) => {
                          const next = new Set(prev);
                          if (next.has(groupKey)) next.delete(groupKey);
                          else next.add(groupKey);
                          return next;
                        })
                      }
                    >
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        {isCollapsed ? (
                          <ChevronRight size={14} aria-hidden="true" />
                        ) : (
                          <ChevronDown size={14} aria-hidden="true" />
                        )}
                        {groupBy === "source" && sample && (
                          <SourceIcon
                            manager={sample.provenance.owningManager}
                            sourceRepo={sample.provenance.sourceRepo}
                            sourceName={groupKey}
                          />
                        )}
                        {groupBy === "harness" && <HarnessIcon harnessId={groupKey} size={14} />}
                        <h2 style={{ margin: 0 }}>{groupKey}</h2>
                      </div>
                      <span className="badge">{groupItems.length} skills</span>
                    </button>
                    {groupBy === "source" && (
                      <ActionMenu
                        label={`Actions for source ${groupKey}`}
                        items={[
                          {
                            id: "upgrade-source",
                            label: "Upgrade source",
                            icon: <ArrowUpCircle size={13} />,
                            onSelect: () => void onOpenUpgrade("author", groupKey),
                          },
                          {
                            id: "remove-source",
                            label: "Remove source",
                            icon: <Trash2 size={13} />,
                            tone: "danger",
                            separatorBefore: true,
                            onSelect: () => void onOpenRemoveSource(groupKey),
                          },
                        ]}
                      />
                    )}
                  </div>
                  {!isCollapsed && (
                    <div style={{ marginTop: 10 }}>
                      {layoutMode === "cards" ? (
                        <div className="discover-grid">{groupItems.map(renderSkillCard)}</div>
                      ) : (
                        <div className="table-wrapper" tabIndex={0}>
                          <table>
                            <tbody>
                              {groupItems.map((sk) => (
                                <tr
                                  key={sk.id}
                                  onClick={() => onSelectSkill(sk.id)}
                                  onContextMenu={(e) =>
                                    openContextMenu(e, buildSkillContextItems(sk))
                                  }
                                >
                                  <td>
                                    <strong>{sk.name}</strong>
                                  </td>
                                  <td>
                                    <span className="badge">{sk.provenance.owningManager}</span>
                                  </td>
                                  <td>
                                    <SkillScopeBadges skill={sk} />
                                  </td>
                                  <td className="mono num">{sk.tokens.descriptionTokens}t</td>
                                  <td className="mono num">{sk.tokens.fullTokens}t</td>
                                  <td className="mono num">{sk.projectCount} proj</td>
                                </tr>
                              ))}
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
        ) : layoutMode === "cards" ? (
          <div className="discover-grid">{pagedSkills.map(renderSkillCard)}</div>
        ) : (
          <div className="table-wrapper" tabIndex={0} role="region" aria-labelledby={invCaptionId}>
            <table>
              <caption id={invCaptionId} className="visually-hidden">
                Discovered skills inventory across harnesses and projects
              </caption>
              <thead>
                <tr>
                  <th scope="col" aria-sort={sortCol === "name" ? sortDir : undefined}>
                    <button type="button" className="sort-btn" onClick={() => onToggleSort("name")}>
                      <span>Skill</span>
                      <SortIcon direction={sortCol === "name" ? sortDir : undefined} />
                    </button>
                  </th>
                  <th scope="col" aria-sort={sortCol === "author" ? sortDir : undefined}>
                    <button
                      type="button"
                      className="sort-btn"
                      onClick={() => onToggleSort("author")}
                    >
                      <span>Source</span>
                      <SortIcon direction={sortCol === "author" ? sortDir : undefined} />
                    </button>
                  </th>
                  <th scope="col" aria-sort={sortCol === "manager" ? sortDir : undefined}>
                    <button
                      type="button"
                      className="sort-btn"
                      onClick={() => onToggleSort("manager")}
                    >
                      <span>Manager</span>
                      <SortIcon direction={sortCol === "manager" ? sortDir : undefined} />
                    </button>
                  </th>
                  <th scope="col">Scope</th>
                  <th scope="col">Harnesses</th>
                  <th scope="col" aria-sort={sortCol === "descTokens" ? sortDir : undefined}>
                    <button
                      type="button"
                      className="sort-btn"
                      onClick={() => onToggleSort("descTokens")}
                    >
                      <span>Desc</span>
                      <SortIcon direction={sortCol === "descTokens" ? sortDir : undefined} />
                    </button>
                  </th>
                  <th scope="col" aria-sort={sortCol === "fullTokens" ? sortDir : undefined}>
                    <button
                      type="button"
                      className="sort-btn"
                      onClick={() => onToggleSort("fullTokens")}
                    >
                      <span>Full</span>
                      <SortIcon direction={sortCol === "fullTokens" ? sortDir : undefined} />
                    </button>
                  </th>
                  <th scope="col" aria-sort={sortCol === "projects" ? sortDir : undefined}>
                    <button
                      type="button"
                      className="sort-btn"
                      onClick={() => onToggleSort("projects")}
                    >
                      <span>Proj</span>
                      <SortIcon direction={sortCol === "projects" ? sortDir : undefined} />
                    </button>
                  </th>
                  <th scope="col" className="sticky-actions-col" style={{ textAlign: "right" }}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {pagedSkills.map((skill) => {
                  const isSelected = selectedSkill?.id === skill.id;
                  const uniqueExposures = Array.from(
                    new Map(skill.exposures.map((e) => [e.harnessId, e])).values(),
                  );
                  const popoverId = `harnesses-${skill.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
                  return (
                    <tr
                      key={skill.id}
                      data-selected={isSelected}
                      onContextMenu={(e) => openContextMenu(e, buildSkillContextItems(skill))}
                      onClick={() =>
                        navigateWithTransition(
                          () => onSelectSkill(isSelected ? null : skill.id),
                          isSelected ? "list-heading" : "detail-heading",
                        )
                      }
                    >
                      <td>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                            flexWrap: "wrap",
                          }}
                        >
                          <strong>{skill.name}</strong>
                          {skill.hasBrokenLinks && (
                            <span className="badge danger" title="Broken symlink exposure(s)">
                              <Link2Off size={10} aria-hidden="true" />
                            </span>
                          )}
                          {skill.hasDrift && (
                            <span
                              className="badge warn"
                              title={skill.driftDetails?.summary ?? "Drift detected"}
                            >
                              <GitCompare size={10} aria-hidden="true" />
                            </span>
                          )}
                          {skill.duplicates && (
                            <span
                              className="badge warn"
                              title={`Duplicates: ${skill.duplicates.reasons.join(", ")}`}
                            >
                              <Copy size={10} aria-hidden="true" />
                            </span>
                          )}
                        </span>
                      </td>
                      <td>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <SourceIcon
                            manager={skill.provenance.owningManager}
                            sourceRepo={skill.provenance.sourceRepo}
                            sourceName={skill.provenance.author}
                          />
                          <span>{skill.provenance.author}</span>
                        </span>
                      </td>
                      <td>
                        <span className="badge">{skill.provenance.owningManager}</span>
                      </td>
                      <td>
                        <SkillScopeBadges skill={skill} />
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="harness-icons-row">
                          {uniqueExposures.slice(0, 5).map((exp) => (
                            <span
                              key={exp.harnessId}
                              className={`harness-icon-chip ${
                                exp.linkType === "symlink-broken" ? "broken" : ""
                              }`}
                              title={`${exp.harnessId} (${exp.scope}:${exp.linkType})`}
                              aria-label={exp.harnessId}
                            >
                              <HarnessIcon harnessId={exp.harnessId} size={13} />
                            </span>
                          ))}
                          {uniqueExposures.length > 0 && (
                            <>
                              <button
                                type="button"
                                className="btn"
                                style={{ minBlockSize: 24, padding: "2px 6px", fontSize: 11 }}
                                popoverTarget={popoverId}
                                aria-label={`Show all ${uniqueExposures.length} harnesses for ${skill.name}`}
                              >
                                {uniqueExposures.length > 5 ? (
                                  <>
                                    <span>+{uniqueExposures.length - 5}</span>
                                    <ChevronDown size={11} aria-hidden="true" />
                                  </>
                                ) : (
                                  <ChevronDown size={11} aria-hidden="true" />
                                )}
                              </button>
                              <div id={popoverId} popover="auto" className="harness-popover">
                                <div className="nav-group-label" style={{ padding: 0 }}>
                                  {skill.name} — Harnesses ({skill.exposures.length})
                                </div>
                                <ul className="harness-popover-list">
                                  {skill.exposures.map((exp, idx) => (
                                    <li key={idx} className="harness-popover-item">
                                      <span
                                        style={{
                                          display: "inline-flex",
                                          alignItems: "center",
                                          gap: 7,
                                        }}
                                      >
                                        <HarnessIcon harnessId={exp.harnessId} size={13} />
                                        <span>{exp.harnessId}</span>
                                      </span>
                                      <span
                                        className={`badge ${
                                          exp.linkType === "symlink-broken" ? "danger" : ""
                                        }`}
                                      >
                                        {exp.scope}:
                                        {exp.linkType === "physical-copy"
                                          ? "copy"
                                          : exp.linkType === "symlink-broken"
                                            ? "broken"
                                            : "link"}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="mono num">{skill.tokens.descriptionTokens}</td>
                      <td className="mono num">{skill.tokens.fullTokens}</td>
                      <td className="mono num">{skill.projectCount}</td>
                      <td
                        className="sticky-actions-col"
                        onClick={(e) => e.stopPropagation()}
                        style={{ textAlign: "right" }}
                      >
                        <ActionMenu
                          label={`Actions for ${skill.name}`}
                          items={[
                            {
                              id: "inspect",
                              label: "Inspect details",
                              icon: <FileText size={13} />,
                              onSelect: () => onSelectSkill(skill.id),
                            },
                            {
                              id: "upgrade",
                              label: "Upgrade",
                              icon: <ArrowUpCircle size={13} />,
                              onSelect: () => void onOpenUpgrade("skill", skill.id),
                            },
                            ...(skill.provenance.owningManager !== "apm"
                              ? [
                                  {
                                    id: "migrate",
                                    label: "Migrate to APM",
                                    icon: <Boxes size={13} />,
                                    onSelect: () => void onOpenMigrate([skill.id]),
                                  },
                                ]
                              : []),
                            {
                              id: "remove",
                              label: "Remove",
                              icon: <Trash2 size={13} />,
                              tone: "danger" as const,
                              separatorBefore: true,
                              onSelect: () => void onOpenRemoveSkill(skill),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {filteredSkills.length > pageSize && (
          <div className="pagination-bar">
            <span className="mono" style={{ color: "var(--muted)" }}>
              {showAll
                ? `Showing all ${filteredSkills.length} skills`
                : `Showing ${safePage * pageSize + 1}–${Math.min(
                    (safePage + 1) * pageSize,
                    filteredSkills.length,
                  )} of ${filteredSkills.length}`}
            </span>
            <div className="toolbar">
              {!showAll && (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={safePage === 0}
                    onClick={() => onPageChange((p) => Math.max(0, p - 1))}
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={safePage >= pageCount - 1}
                    onClick={() => onPageChange((p) => Math.min(pageCount - 1, p + 1))}
                  >
                    Next
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn"
                aria-pressed={showAll}
                onClick={onToggleShowAll}
              >
                {showAll ? "Paginate (50)" : "Show All"}
              </button>
            </div>
          </div>
        )}
      </div>

      {selectedSkill && (
        <SkillDetailView
          skill={selectedSkill}
          allSkills={data.snapshot.skills}
          onBack={() => onSelectSkill(null)}
          onSelectSkill={(id) => onSelectSkill(id)}
          onOpenUpgradeSkill={(id) => onOpenUpgrade("skill", id)}
          onOpenMigrateSkill={(id) => onOpenMigrate([id])}
          onOpenRemoveSkill={onOpenRemoveSkill}
          onOpenRemoveExposure={onOpenRemoveExposure}
        />
      )}
      <ContextMenuPortal menu={contextMenu} onClose={closeContextMenu} />
    </div>
  );
}
