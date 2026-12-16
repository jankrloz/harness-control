import type { InventoryResponse } from "@harness-control/server";
import { CheckCircle2, GitCompare, Layers } from "lucide-react";
import { useState } from "react";

export interface ProjectsPageProps {
  readonly data: InventoryResponse;
}

export function ProjectsPage({ data }: ProjectsPageProps) {
  const [projectsSearch, setProjectsSearch] = useState("");
  const [projectsDriftFilter, setProjectsDriftFilter] = useState<"all" | "drifted" | "sync">("all");

  const projectSkills = data.snapshot.skills.filter((s) => s.projectCount > 0);

  return (
    <section className="panel">
      <div className="topbar" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Cross-Project Aggregation &amp; Drift</h2>
        <div className="toolbar">
          <input
            type="search"
            aria-label="Filter skills or project paths"
            placeholder="Search skills or project paths..."
            value={projectsSearch}
            onChange={(e) => setProjectsSearch(e.target.value)}
            style={{ minWidth: 240 }}
          />
          <div className="chip-group" role="group" aria-label="Drift filter">
            {(
              [
                { id: "all", label: "All", icon: Layers },
                { id: "drifted", label: "Drifted", icon: GitCompare },
                { id: "sync", label: "In Sync", icon: CheckCircle2 },
              ] as const
            ).map((f) => {
              const Icon = f.icon;
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`btn ${projectsDriftFilter === f.id ? "active-chip" : ""}`}
                  aria-pressed={projectsDriftFilter === f.id}
                  onClick={() => setProjectsDriftFilter(f.id)}
                >
                  <Icon size={12} aria-hidden="true" />
                  <span>{f.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {projectSkills.length === 0 ? (
        <div className="empty-state">
          No project-level skills discovered in configured workspace roots.
        </div>
      ) : (
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Projects and drift">
          <table>
            <thead>
              <tr>
                <th scope="col">Skill</th>
                <th scope="col">Project Count</th>
                <th scope="col">Drift</th>
                <th scope="col">Project Paths</th>
              </tr>
            </thead>
            <tbody>
              {projectSkills
                .filter((s) => {
                  if (projectsDriftFilter === "drifted" && !s.hasDrift) return false;
                  if (projectsDriftFilter === "sync" && s.hasDrift) return false;
                  if (!projectsSearch.trim()) return true;
                  const q = projectsSearch.toLowerCase();
                  return (
                    s.name.toLowerCase().includes(q) ||
                    s.projectPaths.some((p) => p.toLowerCase().includes(q))
                  );
                })
                .map((s) => (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td className="mono">{s.projectCount}</td>
                    <td>
                      {s.hasDrift ? (
                        <span className="badge warn">Differs from global</span>
                      ) : (
                        <span className="badge ok">In sync</span>
                      )}
                    </td>
                    <td className="mono">
                      {s.projectPaths.map((p) => (
                        <div key={p}>{p}</div>
                      ))}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
