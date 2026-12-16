import type { InventoryResponse } from "@harness-control/server";
import { AlertTriangle, ChevronDown, ChevronRight, Package, Plus } from "lucide-react";
import { useState } from "react";

export interface SourcesPageProps {
  readonly data: InventoryResponse;
}

export function SourcesPage({ data }: SourcesPageProps) {
  const [sourcesSearch, setSourcesSearch] = useState("");
  const [sourcesFilter, setSourcesFilter] = useState<"all" | "available" | "deprecated">("all");
  const [expandedSources, setExpandedSources] = useState<Set<string>>(() => new Set());

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="toolbar">
        <input
          type="search"
          aria-label="Search sources, repos, or skills"
          placeholder="Search sources, repos, or skills..."
          value={sourcesSearch}
          onChange={(e) => setSourcesSearch(e.target.value)}
          style={{ minWidth: 260 }}
        />
        <div className="chip-group" role="group" aria-label="Source status filter">
          {(
            [
              { id: "all", label: "All Sources", icon: Package },
              { id: "available", label: "Has Available", icon: Plus },
              { id: "deprecated", label: "Has Deprecated", icon: AlertTriangle },
            ] as const
          ).map((f) => {
            const Icon = f.icon;
            return (
              <button
                key={f.id}
                type="button"
                className={`btn ${sourcesFilter === f.id ? "active-chip" : ""}`}
                aria-pressed={sourcesFilter === f.id}
                onClick={() => setSourcesFilter(f.id)}
              >
                <Icon size={12} aria-hidden="true" />
                <span>{f.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => setExpandedSources(new Set(data.sources.map((s) => s.sourceId)))}
        >
          Expand All
        </button>
        <button type="button" className="btn" onClick={() => setExpandedSources(new Set())}>
          Collapse All
        </button>
      </div>

      {data.sources
        .filter((src) => {
          if (sourcesFilter === "available" && src.availableCount === 0) return false;
          if (sourcesFilter === "deprecated" && src.deprecatedCount === 0) return false;
          if (!sourcesSearch.trim()) return true;
          const q = sourcesSearch.toLowerCase();
          return (
            src.author.toLowerCase().includes(q) ||
            (src.sourceRepo ?? "").toLowerCase().includes(q) ||
            (src.marketplaceName ?? "").toLowerCase().includes(q) ||
            src.skills.some((sk) => sk.name.toLowerCase().includes(q))
          );
        })
        .map((src) => {
          const isOpen = expandedSources.has(src.sourceId);
          return (
            <section key={src.sourceId} className="panel">
              <button
                type="button"
                className="source-group-toggle"
                aria-expanded={isOpen}
                onClick={() =>
                  setExpandedSources((prev) => {
                    const next = new Set(prev);
                    if (next.has(src.sourceId)) next.delete(src.sourceId);
                    else next.add(src.sourceId);
                    return next;
                  })
                }
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {isOpen ? (
                    <ChevronDown size={14} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={14} aria-hidden="true" />
                  )}
                  <h2 style={{ margin: 0 }}>
                    {src.marketplaceName ?? src.sourceRepo ?? src.author}{" "}
                    <span className="badge">{src.owningManager}</span>
                  </h2>
                </div>
                <div className="mono">
                  <span className="badge ok">installed: {src.installedCount}</span>
                  <span className="badge">available: {src.availableCount}</span>
                  {src.deprecatedCount > 0 && (
                    <span className="badge warn">deprecated: {src.deprecatedCount}</span>
                  )}
                </div>
              </button>
              {isOpen && (
                <div
                  className="table-wrapper"
                  tabIndex={0}
                  role="region"
                  aria-label={`Skills from ${src.author}`}
                  style={{ marginTop: 10 }}
                >
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Skill</th>
                        <th scope="col">Status</th>
                        <th scope="col">Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {src.skills.map((sk) => (
                        <tr key={sk.name}>
                          <td>
                            <strong>{sk.name}</strong>
                            {sk.pathInSource && (
                              <div className="mono" style={{ color: "var(--muted)" }}>
                                {sk.pathInSource}
                              </div>
                            )}
                          </td>
                          <td>
                            <span
                              className={`badge ${
                                sk.lifecycle === "installed"
                                  ? "ok"
                                  : sk.lifecycle === "deprecated"
                                    ? "warn"
                                    : ""
                              }`}
                            >
                              {sk.lifecycle}
                            </span>
                          </td>
                          <td>
                            {sk.deprecationReason && (
                              <span className="badge warn">{sk.deprecationReason}</span>
                            )}
                            {sk.replacedBy && (
                              <span className="mono">Replaced by: {sk.replacedBy}</span>
                            )}
                            {!sk.deprecationReason && !sk.replacedBy && (
                              <span style={{ color: "var(--muted)" }}>{sk.description ?? ""}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}
    </div>
  );
}
