import type { UsageDashboardSnapshot } from "@harness-control/core";
import type { InventoryResponse } from "@harness-control/server";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { FilterSelect } from "@shared/components/ui/filter-select";
import { Cpu, Layers } from "lucide-react";
import { useState } from "react";
import { SkillBudgetsView } from "./SkillBudgetsView";

export interface UsagePageProps {
  readonly data: InventoryResponse;
  readonly usageMetricsData: UsageDashboardSnapshot | null;
  readonly tokensTab: "budgets" | "requests";
  readonly onTokensTabChange: (tab: "budgets" | "requests") => void;
  readonly onUpgradeAuthor: (author: string) => void;
  readonly onRemoveAuthor: (author: string) => void;
}

export function UsagePage({
  data,
  usageMetricsData,
  tokensTab,
  onTokensTabChange,
  onUpgradeAuthor,
  onRemoveAuthor,
}: UsagePageProps) {
  const [tokensTimeFilter, setTokensTimeFilter] = useState<"all" | "24h" | "7d" | "30d">("all");
  const [tokensHarnessFilter, setTokensHarnessFilter] = useState<string>("all");
  const [tokensModelFilter, setTokensModelFilter] = useState<string>("all");
  const [tokensSubTab, setTokensSubTab] = useState<"logs" | "models">("logs");
  const [tokensChartMode, setTokensChartMode] = useState<"daily" | "hourly">("daily");
  const [tokensMetric, setTokensMetric] = useState<"cost" | "tokens">("cost");
  const [hoveredChartBar, setHoveredChartBar] = useState<{
    label: string;
    primary: string;
    secondary: string;
    xPct: number;
  } | null>(null);

  return (
    <>
      <div className="underline-tabs" role="tablist" aria-label="Token usage views">
        <button
          type="button"
          role="tab"
          className="underline-tab"
          aria-selected={tokensTab === "requests"}
          onClick={() => onTokensTabChange("requests")}
        >
          <Cpu size={13} aria-hidden="true" />
          <span>Request &amp; Model Usage</span>
        </button>
        <button
          type="button"
          role="tab"
          className="underline-tab"
          aria-selected={tokensTab === "budgets"}
          onClick={() => onTokensTabChange("budgets")}
        >
          <Layers size={13} aria-hidden="true" />
          <span>Skill Token Budgets</span>
        </button>
      </div>

      {tokensTab === "requests" ? (
        !usageMetricsData ? (
          <div className="panel" aria-busy="true">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        ) : (
          (() => {
            const now = Date.now();
            const cutoffMs =
              tokensTimeFilter === "24h"
                ? now - 86_400_000
                : tokensTimeFilter === "7d"
                  ? now - 7 * 86_400_000
                  : tokensTimeFilter === "30d"
                    ? now - 30 * 86_400_000
                    : 0;
            const availableHarnesses = Array.from(
              new Set(usageMetricsData.recentRequests.map((r) => r.harnessId)),
            ).sort();
            const availableModels = Array.from(
              new Set(usageMetricsData.recentRequests.map((r) => r.model)),
            ).sort();

            const isFiltered =
              tokensTimeFilter !== "all" ||
              tokensHarnessFilter !== "all" ||
              tokensModelFilter !== "all";

            const filteredRequests = usageMetricsData.recentRequests.filter((r) => {
              if (cutoffMs > 0 && Date.parse(r.timestamp) < cutoffMs) return false;
              if (tokensHarnessFilter !== "all" && r.harnessId !== tokensHarnessFilter) {
                return false;
              }
              if (tokensModelFilter !== "all" && r.model !== tokensModelFilter) return false;
              return true;
            });

            const totalCost = isFiltered
              ? filteredRequests.reduce((sum, r) => sum + r.estimatedCostUsd, 0)
              : usageMetricsData.estimatedCostUsd;
            const totalReqs = isFiltered ? filteredRequests.length : usageMetricsData.totalRequests;
            const totalTokens = isFiltered
              ? filteredRequests.reduce(
                  (sum, r) => sum + r.inputTokens + r.outputTokens + r.cacheReadTokens,
                  0,
                )
              : usageMetricsData.totalTokensProcessed;
            const cacheTotalIn = filteredRequests.reduce(
              (sum, r) => sum + r.inputTokens + r.cacheReadTokens,
              0,
            );
            const cacheReads = filteredRequests.reduce((sum, r) => sum + r.cacheReadTokens, 0);
            const cacheHitPct = isFiltered
              ? cacheTotalIn > 0
                ? Math.round((cacheReads / cacheTotalIn) * 1000) / 10
                : 0
              : usageMetricsData.cacheHitRatePct;

            const hourlyBuckets = isFiltered
              ? (() => {
                  const buckets = Array.from({ length: 24 }, (_, h) => ({
                    hour: `${String(h).padStart(2, "0")}:00`,
                    tokens: 0,
                    requests: 0,
                  }));
                  for (const r of filteredRequests) {
                    const d = new Date(r.timestamp);
                    if (!Number.isNaN(d.getTime())) {
                      const b = buckets[d.getHours()];
                      if (b) {
                        b.tokens += r.inputTokens + r.outputTokens + r.cacheReadTokens;
                        b.requests += 1;
                      }
                    }
                  }
                  return buckets;
                })()
              : usageMetricsData.hourly;

            const modelRows = isFiltered
              ? Array.from(
                  filteredRequests.reduce((acc, r) => {
                    const cur = acc.get(r.model) ?? {
                      model: r.model,
                      requests: 0,
                      inputTokens: 0,
                      outputTokens: 0,
                      cacheReadTokens: 0,
                      estimatedCostUsd: 0,
                    };
                    acc.set(r.model, {
                      model: r.model,
                      requests: cur.requests + 1,
                      inputTokens: cur.inputTokens + r.inputTokens,
                      outputTokens: cur.outputTokens + r.outputTokens,
                      cacheReadTokens: cur.cacheReadTokens + r.cacheReadTokens,
                      estimatedCostUsd: cur.estimatedCostUsd + r.estimatedCostUsd,
                    });
                    return acc;
                  }, new Map<string, (typeof usageMetricsData.byModel)[number]>()),
                )
                  .map(([, v]) => v)
                  .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd)
              : usageMetricsData.byModel;

            const inSum = isFiltered
              ? filteredRequests.reduce((s, r) => s + r.inputTokens, 0)
              : usageMetricsData.totalInputTokens;
            const outSum = isFiltered
              ? filteredRequests.reduce((s, r) => s + r.outputTokens, 0)
              : usageMetricsData.totalOutputTokens;
            const cacheSum = isFiltered
              ? filteredRequests.reduce((s, r) => s + r.cacheReadTokens, 0)
              : usageMetricsData.totalCacheReadTokens;
            const mixTotal = Math.max(1, inSum + outSum + cacheSum);
            const inPct = Math.round((inSum / mixTotal) * 1000) / 10;
            const outPct = Math.round((outSum / mixTotal) * 1000) / 10;
            const cachePct = Math.round((cacheSum / mixTotal) * 1000) / 10;

            const dailyMap = new Map<
              string,
              { date: string; tokens: number; costUsd: number; requests: number }
            >();
            if (isFiltered) {
              for (const r of filteredRequests) {
                const d = new Date(r.timestamp);
                if (Number.isNaN(d.getTime())) continue;
                const key = d.toISOString().slice(0, 10);
                const cur = dailyMap.get(key) ?? {
                  date: key,
                  tokens: 0,
                  costUsd: 0,
                  requests: 0,
                };
                cur.tokens += r.inputTokens + r.outputTokens + r.cacheReadTokens;
                cur.costUsd += r.estimatedCostUsd;
                cur.requests += 1;
                dailyMap.set(key, cur);
              }
            } else {
              for (const d of usageMetricsData.daily) {
                dailyMap.set(d.date, d);
              }
            }
            const dailyBuckets = Array.from(dailyMap.values())
              .sort((a, b) => a.date.localeCompare(b.date))
              .slice(-30);
            const maxDailyTokens = Math.max(1, ...dailyBuckets.map((d) => d.tokens));

            const harnessRows = isFiltered
              ? Array.from(
                  filteredRequests.reduce((acc, r) => {
                    const cur = acc.get(r.harnessId) ?? {
                      harnessId: r.harnessId,
                      requests: 0,
                      inputTokens: 0,
                      outputTokens: 0,
                      cacheReadTokens: 0,
                      estimatedCostUsd: 0,
                      topModel: r.model,
                    };
                    acc.set(r.harnessId, {
                      ...cur,
                      requests: cur.requests + 1,
                      inputTokens: cur.inputTokens + r.inputTokens,
                      outputTokens: cur.outputTokens + r.outputTokens,
                      cacheReadTokens: cur.cacheReadTokens + r.cacheReadTokens,
                      estimatedCostUsd: cur.estimatedCostUsd + r.estimatedCostUsd,
                    });
                    return acc;
                  }, new Map<string, (typeof usageMetricsData.byHarness)[number]>()),
                )
                  .map(([, v]) => v)
                  .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd)
              : usageMetricsData.byHarness;

            const chartItems =
              tokensChartMode === "daily"
                ? dailyBuckets.map((d) => ({
                    key: d.date,
                    label: d.date.slice(5),
                    fullLabel: d.date,
                    value: tokensMetric === "cost" ? d.costUsd : d.tokens,
                    tokens: d.tokens,
                    costUsd: d.costUsd,
                    requests: d.requests,
                  }))
                : hourlyBuckets.map((h) => ({
                    key: h.hour,
                    label: h.hour.slice(0, 2),
                    fullLabel: h.hour,
                    value:
                      tokensMetric === "cost" ? ("costUsd" in h ? Number(h.costUsd) : 0) : h.tokens,
                    tokens: h.tokens,
                    costUsd: "costUsd" in h ? Number(h.costUsd) : 0,
                    requests: h.requests,
                  }));
            const maxChartVal = Math.max(
              tokensMetric === "cost" ? 0.01 : 1,
              ...chartItems.map((i) => i.value),
            );

            return (
              <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
                <div className="panel" style={{ padding: "10px 14px" }}>
                  <div className="filter-bar">
                    <div className="chip-group" role="group" aria-label="Time window">
                      {(
                        [
                          { id: "all", label: "All time" },
                          { id: "24h", label: "24h" },
                          { id: "7d", label: "7d" },
                          { id: "30d", label: "30d" },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={`btn ${tokensTimeFilter === t.id ? "active-chip" : ""}`}
                          onClick={() => setTokensTimeFilter(t.id)}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <div className="filter-group">
                      <FilterSelect
                        ariaLabel="Filter usage by harness"
                        value={tokensHarnessFilter}
                        onValueChange={setTokensHarnessFilter}
                        options={[
                          { value: "all", label: "All Harnesses" },
                          ...availableHarnesses.map((h) => ({ value: h, label: h })),
                        ]}
                      />
                      <FilterSelect
                        ariaLabel="Filter usage by model"
                        value={tokensModelFilter}
                        onValueChange={setTokensModelFilter}
                        options={[
                          { value: "all", label: "All Models" },
                          ...availableModels.map((m) => ({ value: m, label: m })),
                        ]}
                      />
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gap: 14,
                    gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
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
                      <h2 style={{ margin: 0, fontSize: 14 }}>Token Mix</h2>
                      <span className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>
                        {totalTokens.toLocaleString()} total
                      </span>
                    </div>
                    <div
                      style={{
                        height: 10,
                        borderRadius: 999,
                        overflow: "hidden",
                        display: "flex",
                        background: "var(--surface-2)",
                      }}
                    >
                      <div
                        title={`New input: ${inSum.toLocaleString()} (${inPct}%)`}
                        style={{
                          width: `${inPct}%`,
                          background: "#38bdf8",
                          minWidth: inSum > 0 ? 3 : 0,
                        }}
                      />
                      <div
                        title={`Output: ${outSum.toLocaleString()} (${outPct}%)`}
                        style={{
                          width: `${outPct}%`,
                          background: "#a855f7",
                          minWidth: outSum > 0 ? 3 : 0,
                        }}
                      />
                      <div
                        title={`Cache read: ${cacheSum.toLocaleString()} (${cachePct}%)`}
                        style={{
                          width: `${cachePct}%`,
                          background: "var(--accent-fill)",
                          minWidth: cacheSum > 0 ? 3 : 0,
                        }}
                      />
                    </div>
                    <div
                      style={{
                        display: "flex",
                        gap: 14,
                        flexWrap: "wrap",
                        fontSize: 12,
                        color: "var(--muted)",
                      }}
                    >
                      <span>
                        <span style={{ color: "#38bdf8" }}>●</span> New input{" "}
                        <strong style={{ color: "var(--text)" }}>{inSum.toLocaleString()}</strong> (
                        {inPct}%)
                      </span>
                      <span>
                        <span style={{ color: "#a855f7" }}>●</span> Output{" "}
                        <strong style={{ color: "var(--text)" }}>{outSum.toLocaleString()}</strong>{" "}
                        ({outPct}%)
                      </span>
                      <span>
                        <span style={{ color: "var(--accent-text)" }}>●</span> Cache{" "}
                        <strong style={{ color: "var(--text)" }}>
                          {cacheSum.toLocaleString()}
                        </strong>{" "}
                        ({cachePct}%)
                      </span>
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
                      <h2 style={{ margin: 0, fontSize: 14 }}>Daily Intensity</h2>
                      <span className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>
                        {dailyBuckets.length} active day{dailyBuckets.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 4,
                        alignItems: "center",
                      }}
                    >
                      {dailyBuckets.length === 0 ? (
                        <span style={{ fontSize: 12, color: "var(--muted)" }}>
                          No activity in selected window.
                        </span>
                      ) : (
                        dailyBuckets.map((d) => {
                          const ratio = d.tokens / maxDailyTokens;
                          const alpha =
                            ratio > 0.75 ? 1 : ratio > 0.45 ? 0.72 : ratio > 0.2 ? 0.45 : 0.25;
                          return (
                            <div
                              key={d.date}
                              title={`${d.date}: ${d.tokens.toLocaleString()} tokens · $${d.costUsd.toFixed(2)} · ${d.requests} reqs`}
                              style={{
                                width: 14,
                                height: 14,
                                borderRadius: 3,
                                background: "var(--accent-fill)",
                                opacity: alpha,
                              }}
                            />
                          );
                        })
                      )}
                    </div>
                  </section>
                </div>

                <section
                  className="panel"
                  style={{ display: "grid", gap: 12, position: "relative" }}
                  onMouseLeave={() => setHoveredChartBar(null)}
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
                    <div>
                      <h2 style={{ margin: 0 }}>
                        {tokensChartMode === "daily" ? "Daily" : "Hourly"}{" "}
                        {tokensMetric === "cost" ? "Spend" : "Tokens"}
                      </h2>
                      <span className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                        ${totalCost.toFixed(2)} est. cost · {totalReqs.toLocaleString()} reqs ·{" "}
                        {totalTokens.toLocaleString()} tokens · {cacheHitPct}% cache hit
                      </span>
                    </div>
                    <div className="toolbar">
                      <div className="chip-group" role="group" aria-label="Chart granularity">
                        <button
                          type="button"
                          className={`btn ${tokensChartMode === "daily" ? "active-chip" : ""}`}
                          onClick={() => setTokensChartMode("daily")}
                        >
                          Daily
                        </button>
                        <button
                          type="button"
                          className={`btn ${tokensChartMode === "hourly" ? "active-chip" : ""}`}
                          onClick={() => setTokensChartMode("hourly")}
                        >
                          Hourly
                        </button>
                      </div>
                      <div className="chip-group" role="group" aria-label="Chart metric">
                        <button
                          type="button"
                          className={`btn ${tokensMetric === "cost" ? "active-chip" : ""}`}
                          onClick={() => setTokensMetric("cost")}
                        >
                          Cost ($)
                        </button>
                        <button
                          type="button"
                          className={`btn ${tokensMetric === "tokens" ? "active-chip" : ""}`}
                          onClick={() => setTokensMetric("tokens")}
                        >
                          Tokens
                        </button>
                      </div>
                    </div>
                  </div>

                  {hoveredChartBar && (
                    <div
                      className="panel"
                      style={{
                        position: "absolute",
                        top: 46,
                        left: `${Math.min(82, Math.max(8, hoveredChartBar.xPct))}%`,
                        transform: "translateX(-50%)",
                        zIndex: 10,
                        padding: "6px 10px",
                        pointerEvents: "none",
                        background: "var(--surface-2)",
                        borderColor: "var(--border-strong)",
                        boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
                        fontSize: 11.5,
                        whiteSpace: "nowrap",
                      }}
                    >
                      <strong>{hoveredChartBar.label}</strong>
                      <div className="mono" style={{ color: "var(--accent-text)" }}>
                        {hoveredChartBar.primary}
                      </div>
                      <div className="mono" style={{ color: "var(--muted)" }}>
                        {hoveredChartBar.secondary}
                      </div>
                    </div>
                  )}

                  <div style={{ display: "flex", gap: 10, alignItems: "stretch" }}>
                    <div
                      className="mono"
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "space-between",
                        fontSize: 10,
                        color: "var(--muted)",
                        paddingBottom: 18,
                        minWidth: 46,
                        textAlign: "right",
                      }}
                    >
                      <span>
                        {tokensMetric === "cost"
                          ? `$${maxChartVal.toFixed(0)}`
                          : `${Math.round(maxChartVal / 1000).toLocaleString()}k`}
                      </span>
                      <span>
                        {tokensMetric === "cost"
                          ? `$${(maxChartVal / 2).toFixed(0)}`
                          : `${Math.round(maxChartVal / 2000).toLocaleString()}k`}
                      </span>
                      <span>{tokensMetric === "cost" ? "$0" : "0"}</span>
                    </div>
                    <div
                      style={{
                        flex: 1,
                        display: "grid",
                        gridTemplateColumns: `repeat(${Math.max(1, chartItems.length)}, minmax(10px, 1fr))`,
                        alignItems: "end",
                        gap: 4,
                        height: 150,
                        paddingTop: 8,
                      }}
                    >
                      {chartItems.map((item, idx) => {
                        const pct = Math.max(4, Math.round((item.value / maxChartVal) * 100));
                        const xPct =
                          chartItems.length <= 1 ? 50 : ((idx + 0.5) / chartItems.length) * 100;
                        return (
                          <div
                            key={item.key}
                            onMouseEnter={() =>
                              setHoveredChartBar({
                                label: item.fullLabel,
                                primary: `$${item.costUsd.toFixed(2)} · ${item.tokens.toLocaleString()} tokens`,
                                secondary: `${item.requests.toLocaleString()} requests`,
                                xPct,
                              })
                            }
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              alignItems: "center",
                              height: "100%",
                              justifyContent: "flex-end",
                              gap: 4,
                              cursor: "pointer",
                            }}
                          >
                            <div
                              style={{
                                width: "100%",
                                maxWidth: 28,
                                height: `${item.value > 0 ? pct : 3}%`,
                                background: item.value > 0 ? "var(--accent-fill)" : "var(--border)",
                                borderRadius: 4,
                                transition: "filter 120ms ease",
                              }}
                            />
                            <span style={{ fontSize: 9, color: "var(--muted)" }}>{item.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {harnessRows.length > 0 && (
                  <section className="panel" style={{ display: "grid", gap: 10 }}>
                    <h2 style={{ margin: 0, fontSize: 14 }}>By Harness / Provider</h2>
                    <div
                      style={{
                        display: "grid",
                        gap: 10,
                        gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                      }}
                    >
                      {harnessRows.map((hr) => {
                        const hrTokens = hr.inputTokens + hr.outputTokens + hr.cacheReadTokens;
                        const sharePct =
                          totalCost > 0
                            ? Math.round((hr.estimatedCostUsd / totalCost) * 1000) / 10
                            : 0;
                        return (
                          <div
                            key={hr.harnessId}
                            className="panel"
                            style={{
                              padding: "10px 12px",
                              display: "grid",
                              gap: 6,
                              background: "var(--surface-2)",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                              }}
                            >
                              <span
                                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                              >
                                <HarnessIcon harnessId={hr.harnessId} size={14} />
                                <strong>{hr.harnessId}</strong>
                              </span>
                              <span className="mono" style={{ fontWeight: 600 }}>
                                ${hr.estimatedCostUsd.toFixed(2)}
                              </span>
                            </div>
                            {hr.topModel && (
                              <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                                {hr.topModel}
                              </div>
                            )}
                            <div className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>
                              {hrTokens.toLocaleString()} tok · {hr.requests.toLocaleString()} reqs
                              · {sharePct}%
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="panel" style={{ display: "grid", gap: 10 }}>
                  <div
                    className="underline-tabs"
                    role="tablist"
                    aria-label="Usage breakdown"
                    style={{ borderBottom: "1px solid var(--border)" }}
                  >
                    <button
                      type="button"
                      role="tab"
                      className="underline-tab"
                      aria-selected={tokensSubTab === "logs"}
                      onClick={() => setTokensSubTab("logs")}
                    >
                      <span>Request Logs ({filteredRequests.length})</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      className="underline-tab"
                      aria-selected={tokensSubTab === "models"}
                      onClick={() => setTokensSubTab("models")}
                    >
                      <span>Models ({modelRows.length})</span>
                    </button>
                  </div>

                  {tokensSubTab === "models" ? (
                    <div className="table-wrapper" tabIndex={0}>
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">Model</th>
                            <th scope="col">Requests</th>
                            <th scope="col">Input</th>
                            <th scope="col">Output</th>
                            <th scope="col">Cache Hit</th>
                            <th scope="col">Est. Cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {modelRows.map((m) => (
                            <tr key={m.model}>
                              <td>
                                <strong>{m.model}</strong>
                              </td>
                              <td className="mono num">{m.requests.toLocaleString()}</td>
                              <td className="mono num">{m.inputTokens.toLocaleString()}</td>
                              <td className="mono num">{m.outputTokens.toLocaleString()}</td>
                              <td className="mono num">{m.cacheReadTokens.toLocaleString()}</td>
                              <td className="mono num">${m.estimatedCostUsd.toFixed(4)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="table-wrapper" tabIndex={0}>
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">Time</th>
                            <th scope="col">Harness</th>
                            <th scope="col">Model</th>
                            <th scope="col">Cost</th>
                            <th scope="col">Input</th>
                            <th scope="col">Output</th>
                            <th scope="col">Cache Hit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRequests.map((r, idx) => (
                            <tr key={`${r.timestamp}-${idx}`}>
                              <td className="mono" style={{ color: "var(--muted)" }}>
                                {new Date(r.timestamp).toLocaleTimeString()}
                              </td>
                              <td>
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 6,
                                  }}
                                >
                                  <HarnessIcon harnessId={r.harnessId} size={12} />
                                  <span>{r.harnessId}</span>
                                </span>
                              </td>
                              <td>
                                <span className="badge">{r.model}</span>
                              </td>
                              <td className="mono num">${r.estimatedCostUsd.toFixed(4)}</td>
                              <td className="mono num">{r.inputTokens.toLocaleString()}</td>
                              <td className="mono num">{r.outputTokens.toLocaleString()}</td>
                              <td className="mono num">{r.cacheReadTokens.toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            );
          })()
        )
      ) : (
        <SkillBudgetsView
          data={data}
          onUpgradeAuthor={onUpgradeAuthor}
          onRemoveAuthor={onRemoveAuthor}
        />
      )}
    </>
  );
}
