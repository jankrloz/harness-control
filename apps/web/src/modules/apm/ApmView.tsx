import { ContextMenuPortal, useContextMenu } from "@shared/components/ui/context-menu";
import type { ApmDependency, ApmManifestRecord, ApmSnapshot } from "@shared/contracts/contracts";
import {
  AlertTriangle,
  ArrowUpCircle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderGit2,
  FolderOpen,
  Globe,
  Lock,
  RefreshCw,
} from "lucide-react";
import { useMemo, useState } from "react";

export interface ApmViewProps {
  readonly apmData: ApmSnapshot | null;
  readonly loading: boolean;
  readonly onRefresh: () => Promise<void>;
  readonly onRevealPath: (path: string) => Promise<void>;
  readonly onUpgradeApm: (dep?: ApmDependency) => void;
}

export function ApmView({ apmData, loading, onRefresh, onRevealPath, onUpgradeApm }: ApmViewProps) {
  const [search, setSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState<"all" | "user" | "project">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "outdated" | "lockfile">("all");
  const [collapsedManifests, setCollapsedManifests] = useState<Set<string>>(() => new Set());
  const { menu: contextMenu, openContextMenu, closeContextMenu } = useContextMenu();

  const manifests = useMemo(() => {
    const raw = apmData?.manifests ?? [];
    const q = search.trim().toLowerCase();
    return raw.filter((m) => {
      if (scopeFilter !== "all" && m.scope !== scopeFilter) return false;
      if (statusFilter === "outdated" && m.outdatedCount === 0) return false;
      if (statusFilter === "lockfile" && !m.hasLockfile) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.rootDir.toLowerCase().includes(q) ||
        m.manifestPath.toLowerCase().includes(q) ||
        m.dependencies.some(
          (d) => d.name.toLowerCase().includes(q) || d.source.toLowerCase().includes(q),
        )
      );
    });
  }, [apmData, scopeFilter, search, statusFilter]);

  const toggleManifest = (id: string) => {
    setCollapsedManifests((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderStatusBadge = (dep: ApmDependency) => {
    if (dep.updateAvailable || dep.status === "outdated") {
      return (
        <span className="badge warn">
          <AlertTriangle size={11} aria-hidden="true" />
          <span>outdated</span>
        </span>
      );
    }
    if (dep.status === "missing") {
      return <span className="badge danger">missing</span>;
    }
    if (dep.status === "modified") {
      return <span className="badge warn">modified</span>;
    }
    if (dep.status === "installed") {
      return (
        <span className="badge ok">
          <CheckCircle2 size={11} aria-hidden="true" />
          <span>installed</span>
        </span>
      );
    }
    return <span className="badge">{dep.status}</span>;
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="panel" style={{ padding: "10px 14px" }}>
        <div className="filter-bar">
          <input
            type="search"
            className="search-input"
            aria-label="Search APM manifests or dependencies"
            placeholder="Search apm.yml manifests, packages, or repos..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="filter-group">
            <div className="chip-group" role="group" aria-label="APM scope filter">
              {(
                [
                  { id: "all", label: "All Scopes", icon: Boxes },
                  { id: "user", label: "User (~/.apm)", icon: Globe },
                  { id: "project", label: "Projects", icon: FolderGit2 },
                ] as const
              ).map((s) => {
                const Icon = s.icon;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`btn ${scopeFilter === s.id ? "active-chip" : ""}`}
                    onClick={() => setScopeFilter(s.id)}
                  >
                    <Icon size={12} aria-hidden="true" />
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="chip-group" role="group" aria-label="APM status filter">
              <button
                type="button"
                className={`btn ${statusFilter === "all" ? "active-chip" : ""}`}
                onClick={() => setStatusFilter("all")}
              >
                All
              </button>
              <button
                type="button"
                className={`btn ${statusFilter === "outdated" ? "active-chip" : ""}`}
                onClick={() => setStatusFilter("outdated")}
              >
                Outdated ({apmData?.outdatedCount ?? 0})
              </button>
              <button
                type="button"
                className={`btn ${statusFilter === "lockfile" ? "active-chip" : ""}`}
                onClick={() => setStatusFilter("lockfile")}
              >
                Locked
              </button>
            </div>
            <button
              type="button"
              className="btn"
              disabled={loading}
              onClick={() => void onRefresh()}
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>{loading ? "Checking..." : "Check APM"}</span>
            </button>
            {(apmData?.outdatedCount ?? 0) > 0 && (
              <button type="button" className="btn primary" onClick={() => onUpgradeApm()}>
                <ArrowUpCircle size={12} aria-hidden="true" />
                <span>Upgrade All ({apmData?.outdatedCount})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {apmData?.warnings && apmData.warnings.length > 0 && (
        <div className="banner" role="status">
          <span>{apmData.warnings.join(" · ")}</span>
        </div>
      )}

      {!apmData && loading ? (
        <div className="panel" aria-busy="true">
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      ) : manifests.length === 0 ? (
        <div className="panel empty-state">
          <Boxes size={20} aria-hidden="true" />
          <div>No matching `apm.yml` / `apm.yaml` manifests discovered.</div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {manifests.map((m: ApmManifestRecord) => {
            const isOpen = !collapsedManifests.has(m.id);
            return (
              <section key={m.id} className="panel" style={{ display: "grid", gap: 10 }}>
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
                    style={{ flex: 1, minWidth: 240 }}
                    aria-expanded={isOpen}
                    onClick={() => toggleManifest(m.id)}
                  >
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      {isOpen ? (
                        <ChevronDown size={14} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={14} aria-hidden="true" />
                      )}
                      <h2 style={{ margin: 0 }}>{m.name}</h2>
                      {m.version && <span className="badge mono">v{m.version}</span>}
                      <span className="badge">
                        {m.scope === "user" ? (
                          <Globe size={11} aria-hidden="true" />
                        ) : (
                          <FolderGit2 size={11} aria-hidden="true" />
                        )}
                        <span>{m.scope}</span>
                      </span>
                      {m.hasLockfile ? (
                        <span className="badge ok" title={m.lockfilePath}>
                          <Lock size={11} aria-hidden="true" />
                          <span>locked</span>
                        </span>
                      ) : (
                        <span className="badge warn">no lockfile</span>
                      )}
                    </div>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {m.outdatedCount > 0 && (
                        <span className="badge warn">{m.outdatedCount} outdated</span>
                      )}
                      <span className="badge">{m.totalDependencies} deps</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void onRevealPath(m.manifestPath)}
                  >
                    <FolderOpen size={12} aria-hidden="true" />
                    <span>Open manifest</span>
                  </button>
                </div>

                <div className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>
                  {m.manifestPath}
                  {m.description ? ` · ${m.description}` : ""}
                </div>

                {isOpen && m.dependencies.length > 0 && (
                  <div className="table-wrapper" tabIndex={0}>
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Dependency</th>
                          <th scope="col">Source</th>
                          <th scope="col">Current</th>
                          <th scope="col">Latest</th>
                          <th scope="col">Status</th>
                          <th scope="col">Deployed</th>
                          <th
                            scope="col"
                            className="sticky-actions-col"
                            style={{ textAlign: "right" }}
                          >
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {m.dependencies.map((dep) => {
                          const currentRef =
                            dep.currentVersion ?? dep.currentCommit?.slice(0, 7) ?? "—";
                          const latestRef =
                            dep.latestVersion ?? dep.latestCommit?.slice(0, 7) ?? "—";
                          return (
                            <tr
                              key={`${m.id}:${dep.source}:${dep.virtualPath ?? dep.name}`}
                              onContextMenu={(e) =>
                                openContextMenu(e, [
                                  {
                                    id: "upgrade",
                                    label: "Upgrade",
                                    icon: <ArrowUpCircle size={13} />,
                                    onSelect: () => onUpgradeApm(dep),
                                  },
                                  {
                                    id: "copy-source",
                                    label: "Copy Source",
                                    icon: <Copy size={13} />,
                                    onSelect: () => void navigator.clipboard?.writeText(dep.source),
                                  },
                                  {
                                    id: "reveal-manifest",
                                    label: "Reveal Manifest",
                                    icon: <FolderOpen size={13} />,
                                    separatorBefore: true,
                                    onSelect: () => void onRevealPath(m.manifestPath),
                                  },
                                ])
                              }
                            >
                              <td>
                                <strong>{dep.name}</strong>
                                {dep.virtualPath && (
                                  <div
                                    className="mono"
                                    style={{ fontSize: 11, color: "var(--muted)" }}
                                  >
                                    {dep.virtualPath}
                                  </div>
                                )}
                              </td>
                              <td className="mono" style={{ fontSize: 11.5 }}>
                                {dep.source}
                              </td>
                              <td className="mono">{currentRef}</td>
                              <td className="mono">{latestRef}</td>
                              <td>{renderStatusBadge(dep)}</td>
                              <td className="mono num">{dep.deployedPaths.length} paths</td>
                              <td className="sticky-actions-col" style={{ textAlign: "right" }}>
                                <button
                                  type="button"
                                  className={`btn ${dep.updateAvailable ? "primary" : ""}`}
                                  onClick={() => onUpgradeApm(dep)}
                                >
                                  <ArrowUpCircle size={12} aria-hidden="true" />
                                  <span>Upgrade</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {isOpen && m.mcpDependencies.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <span className="filter-group-label">MCP Dependencies:</span>
                    {m.mcpDependencies.map((mcp) => (
                      <span key={mcp.name} className="badge mono">
                        {mcp.name}
                        {mcp.transport ? ` (${mcp.transport})` : ""}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
      <ContextMenuPortal menu={contextMenu} onClose={closeContextMenu} />
    </div>
  );
}
