import type { InventoryResponse } from "@harness-control/server";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { SourceIcon } from "@shared/components/SourceIcon";
import { ArrowUpCircle, Trash2 } from "lucide-react";
import { useState } from "react";

export interface SkillBudgetsViewProps {
  readonly data: InventoryResponse;
  readonly onUpgradeAuthor: (author: string) => void;
  readonly onRemoveAuthor: (author: string) => void;
}

export function SkillBudgetsView({ data, onUpgradeAuthor, onRemoveAuthor }: SkillBudgetsViewProps) {
  const [tokensSearch, setTokensSearch] = useState("");

  return (
    <>
      <div className="toolbar">
        <input
          type="search"
          aria-label="Filter harnesses, authors, or projects"
          placeholder="Filter harnesses, authors, or projects..."
          value={tokensSearch}
          onChange={(e) => setTokensSearch(e.target.value)}
          style={{ minWidth: 280 }}
        />
      </div>
      <div
        style={{
          display: "grid",
          gap: 14,
          gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))",
        }}
      >
        <section className="panel">
          <h2>By Harness (Always-On Description Tokens)</h2>
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tokens by harness">
            <table>
              <thead>
                <tr>
                  <th scope="col">Harness</th>
                  <th scope="col">Skills</th>
                  <th scope="col">Desc Tokens</th>
                  <th scope="col">Full Tokens</th>
                </tr>
              </thead>
              <tbody>
                {data.telemetry.byHarness
                  .filter(
                    (h) =>
                      !tokensSearch.trim() ||
                      h.harnessId.toLowerCase().includes(tokensSearch.toLowerCase()),
                  )
                  .map((h) => (
                    <tr key={h.harnessId}>
                      <td>{h.harnessId}</td>
                      <td className="mono">{h.skillCount}</td>
                      <td className="mono">{h.tokens.descriptionTokens.toLocaleString()}</td>
                      <td className="mono">{h.tokens.fullTokens.toLocaleString()}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <h2>By Source (Sorted by Full Tokens)</h2>
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tokens by source">
            <table>
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">Skills</th>
                  <th scope="col">Desc Tokens</th>
                  <th scope="col">Full Tokens</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.telemetry.byAuthor
                  .filter(
                    (a) =>
                      !tokensSearch.trim() ||
                      a.author.toLowerCase().includes(tokensSearch.toLowerCase()),
                  )
                  .map((a) => (
                    <tr key={a.author}>
                      <td>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <SourceIcon
                            manager={a.sourceRepo?.includes("github.com") ? "npx-skills" : "manual"}
                            sourceRepo={a.sourceRepo}
                            sourceName={a.author}
                          />
                          <span>{a.author}</span>
                        </span>
                      </td>
                      <td className="mono">{a.skillCount}</td>
                      <td className="mono">{a.tokens.descriptionTokens.toLocaleString()}</td>
                      <td className="mono">{a.tokens.fullTokens.toLocaleString()}</td>
                      <td>
                        <div className="toolbar">
                          <button
                            type="button"
                            className="btn"
                            aria-label={`Upgrade all skills from ${a.author}`}
                            onClick={() => onUpgradeAuthor(a.author)}
                          >
                            <ArrowUpCircle size={12} aria-hidden="true" />
                            <span>Upgrade</span>
                          </button>
                          <button
                            type="button"
                            className="btn danger"
                            aria-label={`Remove all skills from ${a.author}`}
                            onClick={() => onRemoveAuthor(a.author)}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel" style={{ gridColumn: "1 / -1" }}>
          <h2>Heaviest Projects by Token Usage</h2>
          {data.telemetry.byProject.length === 0 ? (
            <div className="empty-state">No project-level skills discovered.</div>
          ) : (
            <div
              className="table-wrapper"
              tabIndex={0}
              role="region"
              aria-label="Tokens by project"
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">Project</th>
                    <th scope="col">Skills</th>
                    <th scope="col">Desc Tokens</th>
                    <th scope="col">Full Tokens</th>
                    <th scope="col">Harnesses</th>
                  </tr>
                </thead>
                <tbody>
                  {data.telemetry.byProject
                    .filter(
                      (p) =>
                        !tokensSearch.trim() ||
                        p.projectRoot.toLowerCase().includes(tokensSearch.toLowerCase()),
                    )
                    .map((p) => (
                      <tr key={p.projectRoot}>
                        <td className="mono">{p.projectRoot}</td>
                        <td className="mono">{p.skillCount}</td>
                        <td className="mono">{p.tokens.descriptionTokens.toLocaleString()}</td>
                        <td className="mono">{p.tokens.fullTokens.toLocaleString()}</td>
                        <td>
                          <div className="harness-icons-row">
                            {p.harnesses.slice(0, 6).map((h) => (
                              <span key={h} className="harness-icon-chip" title={h}>
                                <HarnessIcon harnessId={h} size={12} />
                              </span>
                            ))}
                            {p.harnesses.length > 6 && (
                              <span className="badge">+{p.harnesses.length - 6}</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
