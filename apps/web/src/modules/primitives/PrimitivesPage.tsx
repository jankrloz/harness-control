import type { ActionResult, HarnessId, PrimitivesSnapshot } from "@harness-control/core";
import { daemonClient } from "@shared/api/daemon-client";
import { CopyableText } from "@shared/components/CopyableText";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { ActionMenu } from "@shared/components/ui/action-menu";
import { FilterSelect } from "@shared/components/ui/filter-select";
import type {
  HookPrimitiveEntry,
  HooksResponse,
  PrimitiveActionRequest,
  PrimitiveTabId,
  SelectedPrimitive,
} from "@shared/contracts/contracts";
import { navigateWithTransition } from "@shared/lib/navigation";
import {
  AlertTriangle,
  ArrowUpCircle,
  Boxes,
  Check,
  FileText,
  FolderOpen,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { HooksAuditPanel } from "./HooksAuditPanel";
import { PrimitiveDetailView } from "./PrimitiveDetailView";

export interface PrimitivesPageProps {
  readonly primitivesData: PrimitivesSnapshot | null;
  readonly hooksData: HooksResponse | null;
  readonly primitiveTab: PrimitiveTabId;
  readonly onPrimitiveTabChange: (tab: PrimitiveTabId) => void;
  readonly selectedPrimitive: SelectedPrimitive | null;
  readonly onSelectPrimitive: (primitive: SelectedPrimitive | null) => void;
  readonly harnessFilter: HarnessId | "all";
  readonly profileFilter: string;
  readonly onProfileFilterChange: (profile: string) => void;
  readonly profileList: readonly string[];
  readonly onOpenPrimitiveAction: (req: PrimitiveActionRequest) => Promise<void>;
  readonly onHookCleanupDone: (res: ActionResult) => void;
}

export function PrimitivesPage({
  primitivesData,
  hooksData,
  primitiveTab,
  onPrimitiveTabChange,
  selectedPrimitive,
  onSelectPrimitive,
  harnessFilter,
  profileFilter,
  onProfileFilterChange,
  profileList,
  onOpenPrimitiveAction,
  onHookCleanupDone,
}: PrimitivesPageProps) {
  const [primitiveSearch, setPrimitiveSearch] = useState("");
  const [primitiveHealthFilter, setPrimitiveHealthFilter] = useState<"all" | "drifted">("all");
  const [primitiveManagerFilter, setPrimitiveManagerFilter] = useState<string>("all");

  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      <div
        className={selectedPrimitive ? "spa-view inactive" : "spa-view"}
        aria-hidden={Boolean(selectedPrimitive)}
        inert={Boolean(selectedPrimitive)}
        style={{ display: "grid", gap: 14, minWidth: 0 }}
      >
        <div className="underline-tabs" role="tablist" aria-label="Primitive categories">
          {(
            [
              { id: "mcp", label: `MCP Servers (${primitivesData?.mcpServers.length ?? 0})` },
              { id: "command", label: `Commands (${primitivesData?.commands.length ?? 0})` },
              { id: "prompt", label: `Prompts (${primitivesData?.prompts.length ?? 0})` },
              {
                id: "hook",
                label: `Hooks (${hooksData?.total ?? primitivesData?.hooks.length ?? 0})`,
              },
              { id: "lsp", label: `LSPs (${primitivesData?.lsps.length ?? 0})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              className="underline-tab"
              aria-selected={primitiveTab === t.id}
              onClick={() => onPrimitiveTabChange(t.id)}
            >
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="panel" style={{ padding: "10px 14px" }}>
          <div className="filter-bar">
            <input
              type="search"
              className="search-input"
              aria-label="Filter primitives"
              placeholder={`Search ${primitiveTab}s, paths, or commands...`}
              value={primitiveSearch}
              onChange={(e) => setPrimitiveSearch(e.target.value)}
            />
            <div className="filter-group">
              <FilterSelect
                ariaLabel="Filter primitives by profile"
                value={profileFilter}
                onValueChange={onProfileFilterChange}
                options={[
                  { value: "all", label: "All Profiles" },
                  ...profileList.map((p) => ({ value: p, label: `@${p}` })),
                ]}
              />
              <FilterSelect
                ariaLabel="Filter by manager"
                value={primitiveManagerFilter}
                onValueChange={setPrimitiveManagerFilter}
                options={[
                  { value: "all", label: "All Managers" },
                  { value: "apm", label: "apm" },
                  { value: "claude-plugin", label: "claude-plugin" },
                  { value: "gemini-extension", label: "gemini-extension" },
                  { value: "manual", label: "manual" },
                ]}
              />
              <div className="chip-group" role="group" aria-label="Primitive health filter">
                <button
                  type="button"
                  className={`btn ${primitiveHealthFilter === "all" ? "active-chip" : ""}`}
                  onClick={() => setPrimitiveHealthFilter("all")}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`btn ${primitiveHealthFilter === "drifted" ? "active-chip" : ""}`}
                  onClick={() => setPrimitiveHealthFilter("drifted")}
                >
                  Drifted
                </button>
              </div>
            </div>
          </div>
        </div>

        {!primitivesData ? (
          <div className="panel" aria-busy="true">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        ) : primitiveTab === "hook" ? (
          <HooksAuditPanel
            hooksResponse={hooksData}
            fallbackHooks={(primitivesData.hooks ?? []) as readonly HookPrimitiveEntry[]}
            search={primitiveSearch}
            harnessFilter={harnessFilter}
            profileFilter={profileFilter}
            managerFilter={primitiveManagerFilter}
            onInspectHook={(hook) =>
              navigateWithTransition(() => onSelectPrimitive(hook), "detail-heading")
            }
            onRevealPath={async (targetPath) => {
              await daemonClient.revealPath(targetPath);
            }}
            onPreviewHookCleanup={(req) => daemonClient.previewHookCleanup(req)}
            onExecuteHookCleanup={(req) => daemonClient.executeHookCleanup(req)}
            onCleanupDone={onHookCleanupDone}
          />
        ) : primitiveTab === "mcp" ? (
          (() => {
            const q = primitiveSearch.trim().toLowerCase();
            const filteredMcps = primitivesData.mcpServers.filter((m) => {
              if (harnessFilter !== "all" && !m.harnesses.includes(harnessFilter)) return false;
              if (primitiveManagerFilter !== "all" && m.owningManager !== primitiveManagerFilter) {
                return false;
              }
              if (primitiveHealthFilter === "drifted" && !m.hasDrift) return false;
              if (!q) return true;
              return (
                m.name.toLowerCase().includes(q) ||
                m.commandOrUrl.toLowerCase().includes(q) ||
                m.configPaths.some((p) => p.toLowerCase().includes(q))
              );
            });
            const matrixHarnesses = Array.from(
              new Set(filteredMcps.flatMap((m) => m.harnesses)),
            ).sort();
            return filteredMcps.length === 0 ? (
              <div className="panel empty-state">No matching MCP servers configured.</div>
            ) : (
              <div className="table-wrapper" tabIndex={0}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">MCP Server</th>
                      <th scope="col">Manager</th>
                      <th scope="col">Scope</th>
                      <th scope="col">Transport</th>
                      <th scope="col">Command / Endpoint</th>
                      <th scope="col">Tokens</th>
                      {matrixHarnesses.map((hId) => (
                        <th key={hId} scope="col" title={hId}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <HarnessIcon harnessId={hId} size={12} />
                            <span>{hId}</span>
                          </span>
                        </th>
                      ))}
                      <th scope="col" className="sticky-actions-col" style={{ textAlign: "right" }}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMcps.map((mcp) => {
                      const firstPath = mcp.configPaths[0];
                      const firstHarness = mcp.harnesses[0];
                      return (
                        <tr
                          key={mcp.name}
                          data-selected={selectedPrimitive?.id === mcp.id}
                          onClick={() =>
                            navigateWithTransition(
                              () => onSelectPrimitive({ ...mcp, kind: "mcp" }),
                              "detail-heading",
                            )
                          }
                        >
                          <td>
                            <div className="skill-name-cell">
                              <strong>{mcp.name}</strong>
                              {mcp.hasDrift && (
                                <span
                                  className="badge warn"
                                  title={mcp.driftSummary ?? "Conflicting MCP config"}
                                >
                                  <AlertTriangle size={11} aria-hidden="true" />
                                  <span>drift</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <span className="badge">{mcp.owningManager}</span>
                          </td>
                          <td>
                            <span className="badge">{mcp.scope}</span>
                          </td>
                          <td>
                            <span className="badge">{mcp.transport}</span>
                          </td>
                          <td>
                            <CopyableText text={mcp.commandOrUrl} maxWidth={260} />
                          </td>
                          <td className="mono num">{mcp.estimatedTokens}</td>
                          {matrixHarnesses.map((hId) => {
                            const enabled = mcp.harnesses.includes(hId);
                            return (
                              <td key={hId}>
                                {enabled ? (
                                  <span className="badge ok" title={`Configured in ${hId}`}>
                                    <Check size={11} aria-hidden="true" />
                                  </span>
                                ) : (
                                  <span style={{ color: "var(--muted)" }}>—</span>
                                )}
                              </td>
                            );
                          })}
                          <td
                            className="sticky-actions-col"
                            style={{ textAlign: "right" }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <ActionMenu
                              label={`Actions for MCP ${mcp.name}`}
                              items={[
                                {
                                  id: "inspect",
                                  label: "Inspect details",
                                  icon: <FileText size={13} />,
                                  onSelect: () => onSelectPrimitive({ ...mcp, kind: "mcp" }),
                                },
                                {
                                  id: "upgrade",
                                  label: "Upgrade",
                                  icon: <ArrowUpCircle size={13} />,
                                  onSelect: () =>
                                    void onOpenPrimitiveAction({
                                      action: "upgrade",
                                      kind: "mcp",
                                      name: mcp.name,
                                      owningManager: mcp.owningManager,
                                      scope: mcp.scope,
                                      ...(firstHarness ? { harnessId: firstHarness } : {}),
                                      ...(firstPath ? { path: firstPath } : {}),
                                    }),
                                },
                                ...(mcp.owningManager !== "apm"
                                  ? [
                                      {
                                        id: "migrate",
                                        label: "Migrate to APM",
                                        icon: <Boxes size={13} />,
                                        onSelect: () =>
                                          void onOpenPrimitiveAction({
                                            action: "migrate-to-apm",
                                            kind: "mcp",
                                            name: mcp.name,
                                            owningManager: mcp.owningManager,
                                            scope: mcp.scope,
                                            ...(firstHarness ? { harnessId: firstHarness } : {}),
                                            ...(firstPath ? { path: firstPath } : {}),
                                          }),
                                      },
                                    ]
                                  : []),
                                ...(firstPath
                                  ? [
                                      {
                                        id: "reveal",
                                        label: "Open config in Finder",
                                        icon: <FolderOpen size={13} />,
                                        onSelect: () => void daemonClient.revealPath(firstPath),
                                      },
                                    ]
                                  : []),
                                {
                                  id: "remove",
                                  label: "Remove",
                                  icon: <Trash2 size={13} />,
                                  tone: "danger" as const,
                                  separatorBefore: true,
                                  onSelect: () =>
                                    void onOpenPrimitiveAction({
                                      action: "remove",
                                      kind: "mcp",
                                      name: mcp.name,
                                      owningManager: mcp.owningManager,
                                      scope: mcp.scope,
                                      ...(firstHarness ? { harnessId: firstHarness } : {}),
                                      ...(firstPath ? { path: firstPath } : {}),
                                    }),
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
            );
          })()
        ) : (
          (() => {
            const rawList =
              primitiveTab === "command"
                ? primitivesData.commands
                : primitiveTab === "prompt"
                  ? primitivesData.prompts
                  : primitivesData.lsps;
            const q = primitiveSearch.trim().toLowerCase();
            const list = rawList.filter((item) => {
              if (harnessFilter !== "all" && item.harnessId !== harnessFilter) return false;
              const itemProfile = (item as HookPrimitiveEntry).profile ?? "default";
              if (profileFilter !== "all" && itemProfile !== profileFilter) return false;
              if (
                primitiveManagerFilter !== "all" &&
                item.owningManager !== primitiveManagerFilter
              ) {
                return false;
              }
              if (primitiveHealthFilter === "drifted" && !item.hasDrift) return false;
              if (!q) return true;
              return (
                item.name.toLowerCase().includes(q) ||
                item.path.toLowerCase().includes(q) ||
                (item.detail?.toLowerCase().includes(q) ?? false)
              );
            });
            return list.length === 0 ? (
              <div className="panel empty-state">No matching {primitiveTab}s discovered.</div>
            ) : (
              <div className="table-wrapper" tabIndex={0}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Manager</th>
                      <th scope="col">Scope</th>
                      <th scope="col">Harness</th>
                      <th scope="col">Detail</th>
                      <th scope="col">Tokens</th>
                      <th scope="col">Path</th>
                      <th scope="col" className="sticky-actions-col" style={{ textAlign: "right" }}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((item) => (
                      <tr
                        key={item.id}
                        data-selected={selectedPrimitive?.id === item.id}
                        onClick={() =>
                          navigateWithTransition(() => onSelectPrimitive(item), "detail-heading")
                        }
                      >
                        <td>
                          <div className="skill-name-cell">
                            <strong>{item.name}</strong>
                            {item.hasDrift && (
                              <span
                                className="badge warn"
                                title={item.driftSummary ?? "Duplicate or drifted primitive"}
                              >
                                <AlertTriangle size={11} aria-hidden="true" />
                                <span>drift</span>
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className="badge">{item.owningManager}</span>
                        </td>
                        <td>
                          <span className="badge">{item.scope}</span>
                        </td>
                        <td>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <HarnessIcon harnessId={item.harnessId} size={12} />
                            <span>{item.harnessId}</span>
                          </span>
                        </td>
                        <td style={{ color: "var(--muted)" }}>{item.detail ?? "—"}</td>
                        <td className="mono num">{item.estimatedTokens}</td>
                        <td>
                          <CopyableText text={item.path} maxWidth={320} />
                        </td>
                        <td
                          className="sticky-actions-col"
                          style={{ textAlign: "right" }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <ActionMenu
                            label={`Actions for ${item.name}`}
                            items={[
                              {
                                id: "inspect",
                                label: "Inspect details",
                                icon: <FileText size={13} />,
                                onSelect: () => onSelectPrimitive(item),
                              },
                              {
                                id: "upgrade",
                                label: "Upgrade",
                                icon: <ArrowUpCircle size={13} />,
                                onSelect: () =>
                                  void onOpenPrimitiveAction({
                                    action: "upgrade",
                                    kind: item.kind,
                                    name: item.name,
                                    harnessId: item.harnessId,
                                    owningManager: item.owningManager,
                                    scope: item.scope,
                                    path: item.path,
                                  }),
                              },
                              ...(item.owningManager !== "apm"
                                ? [
                                    {
                                      id: "migrate",
                                      label: "Migrate to APM",
                                      icon: <Boxes size={13} />,
                                      onSelect: () =>
                                        void onOpenPrimitiveAction({
                                          action: "migrate-to-apm",
                                          kind: item.kind,
                                          name: item.name,
                                          harnessId: item.harnessId,
                                          owningManager: item.owningManager,
                                          scope: item.scope,
                                          path: item.path,
                                        }),
                                    },
                                  ]
                                : []),
                              {
                                id: "reveal",
                                label: "Open in Finder",
                                icon: <FolderOpen size={13} />,
                                onSelect: () => void daemonClient.revealPath(item.path),
                              },
                              {
                                id: "remove",
                                label: "Remove",
                                icon: <Trash2 size={13} />,
                                tone: "danger" as const,
                                separatorBefore: true,
                                onSelect: () =>
                                  void onOpenPrimitiveAction({
                                    action: "remove",
                                    kind: item.kind,
                                    name: item.name,
                                    harnessId: item.harnessId,
                                    owningManager: item.owningManager,
                                    scope: item.scope,
                                    path: item.path,
                                  }),
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()
        )}
      </div>

      {selectedPrimitive && (
        <PrimitiveDetailView
          primitive={selectedPrimitive}
          primitiveTab={primitiveTab}
          onBack={() => onSelectPrimitive(null)}
          onOpenPrimitiveAction={onOpenPrimitiveAction}
        />
      )}
    </div>
  );
}
