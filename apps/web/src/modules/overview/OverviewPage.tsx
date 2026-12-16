import type { InventoryResponse } from "@harness-control/server";
import type { ViewId } from "@shared/contracts/contracts";
import { ArrowUpCircle, Compass, Cpu, FolderGit2, Layers, Package, Sparkles } from "lucide-react";

export interface OverviewPageProps {
  readonly data: InventoryResponse;
  readonly brokenCount: number;
  readonly driftCount: number;
  readonly duplicatesCount: number;
  readonly unusedCount: number;
  readonly cleanupCandidatesCount: number;
  readonly onNavigateView: (view: ViewId) => void;
  readonly onSelectSkill: (skillId: string) => void;
  readonly onOpenUpgradeAll: () => void;
}

export function OverviewPage({
  data,
  brokenCount,
  driftCount,
  duplicatesCount,
  unusedCount,
  cleanupCandidatesCount,
  onNavigateView,
  onSelectSkill,
  onOpenUpgradeAll,
}: OverviewPageProps) {
  const workspaceCards = [
    {
      id: "inventory" as const,
      title: "Skills Library",
      desc: "Browse, filter by scope/manager/source, inspect SKILL.md, and resolve individual conflicts.",
      meta: `${data.snapshot.skills.length} skills`,
      icon: Layers,
    },
    {
      id: "cleanup" as const,
      title: "Cleanup Planner",
      desc: "Queue deduplication, drift resolution, unused removal, and migration with token-savings preview.",
      meta: `${cleanupCandidatesCount} candidates`,
      icon: Sparkles,
    },
    {
      id: "discover" as const,
      title: "Discover & Install",
      desc: "Search skills.sh & npx skills trending catalogs and install via npx-skills or APM.",
      meta: "skills.sh + CLI",
      icon: Compass,
    },
    {
      id: "tokens" as const,
      title: "Token Usage",
      desc: "Measure global vs project token footprint, heaviest harnesses, sources, and workspaces.",
      meta: `${data.telemetry.totalTokens.descriptionTokens.toLocaleString()} desc tokens`,
      icon: Cpu,
    },
    {
      id: "projects" as const,
      title: "Projects & Drift",
      desc: "Audit project-level skill overrides, global/project overlap, and multi-manager drift.",
      meta: `${driftCount} drifted`,
      icon: FolderGit2,
    },
    {
      id: "sources" as const,
      title: "Sources & Catalog",
      desc: "Inspect upstream GitHub repos, Claude marketplaces, deprecations, and batch upgrades.",
      meta: `${data.sources.length} sources`,
      icon: Package,
    },
  ] as const;

  return (
    <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
      <section
        className="panel"
        style={{
          padding: 18,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
          borderColor: "var(--accent)",
        }}
      >
        <div style={{ display: "grid", gap: 4 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Unified AI Harness Control Plane</h2>
          <div style={{ color: "var(--muted)", fontSize: 13 }}>
            {data.snapshot.skills.length} skills across {data.snapshot.harnessesScanned.length}{" "}
            harnesses · {brokenCount} broken · {driftCount} drifted · {duplicatesCount} duplicated ·{" "}
            {unusedCount} unused
          </div>
        </div>
        <div className="toolbar">
          <button type="button" className="btn primary" onClick={() => onNavigateView("cleanup")}>
            <Sparkles size={14} aria-hidden="true" />
            <span>Open Cleanup ({cleanupCandidatesCount})</span>
          </button>
          <button type="button" className="btn" onClick={() => onNavigateView("inventory")}>
            <Layers size={14} aria-hidden="true" />
            <span>Browse Library</span>
          </button>
          <button type="button" className="btn" onClick={() => onNavigateView("discover")}>
            <Compass size={14} aria-hidden="true" />
            <span>Discover Skills</span>
          </button>
          <button type="button" className="btn" onClick={onOpenUpgradeAll}>
            <ArrowUpCircle size={14} aria-hidden="true" />
            <span>Upgrade All</span>
          </button>
        </div>
      </section>

      <section className="discover-grid" aria-label="Workspace views">
        {workspaceCards.map((card) => {
          const Icon = card.icon;
          return (
            <article
              key={card.id}
              className="discover-card"
              style={{ cursor: "pointer" }}
              onClick={() => onNavigateView(card.id)}
            >
              <div className="discover-card-head">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <Icon size={15} aria-hidden="true" />
                  <strong style={{ fontSize: 14 }}>{card.title}</strong>
                </span>
                <span className="badge">{card.meta}</span>
              </div>
              <div style={{ color: "var(--muted)", fontSize: 12.5 }}>{card.desc}</div>
            </article>
          );
        })}
      </section>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
          gap: 14,
        }}
      >
        <section className="panel" style={{ display: "grid", gap: 10 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <h2 style={{ margin: 0 }}>Heaviest Skills (Full Tokens)</h2>
            <button type="button" className="text-link" onClick={() => onNavigateView("inventory")}>
              View all
            </button>
          </div>
          <div className="table-wrapper">
            <table>
              <tbody>
                {[...data.snapshot.skills]
                  .sort((a, b) => b.tokens.fullTokens - a.tokens.fullTokens)
                  .slice(0, 5)
                  .map((sk) => (
                    <tr key={sk.id} onClick={() => onSelectSkill(sk.id)}>
                      <td>
                        <strong>{sk.name}</strong>
                      </td>
                      <td>
                        <span className="badge">{sk.provenance.owningManager}</span>
                      </td>
                      <td className="mono num">{sk.tokens.fullTokens.toLocaleString()}t</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel" style={{ display: "grid", gap: 10 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <h2 style={{ margin: 0 }}>Heaviest Projects</h2>
            <button type="button" className="text-link" onClick={() => onNavigateView("tokens")}>
              Token details
            </button>
          </div>
          {data.telemetry.byProject.length === 0 ? (
            <div style={{ color: "var(--muted)", fontSize: 13 }}>
              No project-scoped skills discovered.
            </div>
          ) : (
            <div className="table-wrapper">
              <table>
                <tbody>
                  {data.telemetry.byProject.slice(0, 5).map((p) => (
                    <tr key={p.projectRoot} onClick={() => onNavigateView("projects")}>
                      <td>
                        <span className="mono" title={p.projectRoot}>
                          {p.projectRoot.split("/").slice(-2).join("/")}
                        </span>
                      </td>
                      <td className="mono num">{p.skillCount} skills</td>
                      <td className="mono num">{p.tokens.fullTokens.toLocaleString()}t</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
