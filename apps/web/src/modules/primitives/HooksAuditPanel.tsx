import type { ActionResult, HarnessId } from "@harness-control/core";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  FolderOpen,
  Link2Off,
  PauseCircle,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { ActionMenu } from "@shared/components/ui/action-menu";
import { ContextMenuPortal, useContextMenu } from "@shared/components/ui/context-menu";
import { FilterSelect } from "@shared/components/ui/filter-select";
import { ModalDialog } from "@shared/components/ui/modal-dialog";
import type {
  HookCleanupMode,
  HookCleanupPreview,
  HookCleanupRequest,
  HookCleanupTarget,
  HookPrimitiveEntry,
  HooksResponse,
} from "@shared/contracts/contracts";

const KNOWN_TOOL_GROUPS = [
  "orca",
  "vibe-island",
  "open-island",
  "keepresso",
  "superset",
  "tokenade",
  "apm",
] as const;

export interface HooksAuditPanelProps {
  readonly hooksResponse: HooksResponse | null;
  readonly fallbackHooks: readonly HookPrimitiveEntry[];
  readonly search: string;
  readonly harnessFilter: HarnessId | "all";
  readonly profileFilter: string;
  readonly managerFilter: string;
  readonly onInspectHook: (hook: HookPrimitiveEntry) => void;
  readonly onRevealPath: (path: string) => Promise<void>;
  readonly onPreviewHookCleanup: (req: HookCleanupRequest) => Promise<HookCleanupPreview>;
  readonly onExecuteHookCleanup: (req: HookCleanupRequest) => Promise<ActionResult>;
  readonly onCleanupDone: (res: ActionResult) => void;
}

function isHookBroken(item: HookPrimitiveEntry): boolean {
  return item.hook?.broken === true || item.hook?.targetExists === false;
}

function toCleanupTarget(item: HookPrimitiveEntry): HookCleanupTarget {
  return {
    hookId: item.id,
    name: item.name,
    harnessId: item.harnessId,
    ...(item.hook?.profile || item.profile ? { profile: item.hook?.profile ?? item.profile } : {}),
    ...(item.hook?.profilePath ? { profilePath: item.hook.profilePath } : {}),
    path: item.hook?.configPath ?? item.path,
    owningManager: item.owningManager,
    ...(item.hook?.event ? { event: item.hook.event } : {}),
    ...(item.hook?.matcher ? { matcher: item.hook.matcher } : {}),
    ...(item.hook?.command ? { command: item.hook.command } : {}),
    scope: item.scope,
  };
}

export function HooksAuditPanel({
  hooksResponse,
  fallbackHooks,
  search,
  harnessFilter,
  profileFilter,
  managerFilter,
  onInspectHook,
  onRevealPath,
  onPreviewHookCleanup,
  onExecuteHookCleanup,
  onCleanupDone,
}: HooksAuditPanelProps) {
  const [toolGroupFilter, setToolGroupFilter] = useState<string>("all");
  const [hookHealthFilter, setHookHealthFilter] = useState<"all" | "broken" | "drifted" | "manual">(
    "all",
  );
  const [groupBy, setGroupBy] = useState<"none" | "toolGroup" | "harness" | "profile">("toolGroup");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [cleanupState, setCleanupState] = useState<{
    req: HookCleanupRequest;
    preview: HookCleanupPreview;
  } | null>(null);
  const [confirmManual, setConfirmManual] = useState(false);
  const [executing, setExecuting] = useState(false);
  const { menu: contextMenu, openContextMenu, closeContextMenu } = useContextMenu();

  const rawHooks = hooksResponse?.hooks ?? fallbackHooks;

  const toolGroups = useMemo(() => {
    const discovered = new Set<string>(KNOWN_TOOL_GROUPS);
    for (const h of rawHooks) {
      if (h.hook?.toolGroup) discovered.add(h.hook.toolGroup);
    }
    return Array.from(discovered).filter((tg) =>
      rawHooks.some((h) => (h.hook?.toolGroup ?? "other") === tg),
    );
  }, [rawHooks]);

  const brokenCount = useMemo(() => rawHooks.filter((h) => isHookBroken(h)).length, [rawHooks]);

  const filteredHooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rawHooks.filter((item) => {
      if (harnessFilter !== "all" && item.harnessId !== harnessFilter) return false;
      const itemProfile = item.hook?.profile ?? item.profile ?? "default";
      if (profileFilter !== "all" && itemProfile !== profileFilter) return false;
      if (managerFilter !== "all" && item.owningManager !== managerFilter) return false;
      const tg = item.hook?.toolGroup ?? "other";
      if (toolGroupFilter !== "all" && tg !== toolGroupFilter) return false;
      if (hookHealthFilter === "broken" && !isHookBroken(item)) return false;
      if (hookHealthFilter === "drifted" && !item.hasDrift) return false;
      if (hookHealthFilter === "manual" && item.owningManager !== "manual") return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.path.toLowerCase().includes(q) ||
        (item.detail?.toLowerCase().includes(q) ?? false) ||
        (item.hook?.command.toLowerCase().includes(q) ?? false) ||
        (item.hook?.targetPath?.toLowerCase().includes(q) ?? false) ||
        (item.hook?.event.toLowerCase().includes(q) ?? false) ||
        tg.toLowerCase().includes(q)
      );
    });
  }, [
    harnessFilter,
    hookHealthFilter,
    managerFilter,
    profileFilter,
    rawHooks,
    search,
    toolGroupFilter,
  ]);

  const groupedHooks = useMemo(() => {
    if (groupBy === "none") return null;
    const map = new Map<string, HookPrimitiveEntry[]>();
    for (const item of filteredHooks) {
      const key =
        groupBy === "toolGroup"
          ? (item.hook?.toolGroup ?? "other")
          : groupBy === "harness"
            ? item.harnessId
            : (item.hook?.profile ?? item.profile ?? "default");
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredHooks, groupBy]);

  const selectedHooks = useMemo(
    () => filteredHooks.filter((h) => selectedIds.has(h.id)),
    [filteredHooks, selectedIds],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openCleanupModal = async (targets: readonly HookCleanupTarget[], mode: HookCleanupMode) => {
    const req: HookCleanupRequest = { targets, mode, confirmManual: false };
    const preview = await onPreviewHookCleanup(req);
    setConfirmManual(false);
    setCleanupState({ req, preview });
  };

  const renderHookRow = (item: HookPrimitiveEntry) => {
    const broken = isHookBroken(item);
    const tg = item.hook?.toolGroup;
    const profile = item.hook?.profile ?? item.profile;
    const eventName = item.hook?.event;
    const matcher = item.hook?.matcher;
    const command = item.hook?.command ?? item.detail ?? "—";
    const targetPath = item.hook?.targetPath;
    const configPath = item.hook?.configPath ?? item.path;
    const checked = selectedIds.has(item.id);

    return (
      <tr
        key={item.id}
        onClick={() => onInspectHook(item)}
        onContextMenu={(e) =>
          openContextMenu(e, [
            {
              id: "inspect",
              label: "Inspect",
              icon: <FileText size={13} />,
              onSelect: () => onInspectHook(item),
            },
            {
              id: "copy-cmd",
              label: "Copy Command",
              icon: <Copy size={13} />,
              onSelect: () => void navigator.clipboard?.writeText(command),
            },
            {
              id: "reveal",
              label: "Reveal Config",
              icon: <FolderOpen size={13} />,
              onSelect: () => void onRevealPath(configPath),
            },
            {
              id: "disable",
              label: "Disable",
              icon: <PauseCircle size={13} />,
              separatorBefore: true,
              onSelect: () => void openCleanupModal([toCleanupTarget(item)], "disable"),
            },
            {
              id: "remove",
              label: "Remove",
              icon: <Trash2 size={13} />,
              tone: "danger",
              onSelect: () => void openCleanupModal([toCleanupTarget(item)], "remove"),
            },
          ])
        }
      >
        <td style={{ width: 32 }} onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            aria-label={`Select hook ${item.name}`}
            checked={checked}
            onChange={() => toggleSelect(item.id)}
            style={{ minBlockSize: "auto" }}
          />
        </td>
        <td>
          <div style={{ display: "grid", gap: 3 }}>
            <div className="skill-name-cell">
              <strong>{item.name}</strong>
              {broken && (
                <span
                  className="badge danger"
                  title={
                    targetPath
                      ? `Missing binary/script on disk: ${targetPath}`
                      : "Hook target binary missing on disk"
                  }
                >
                  <Link2Off size={11} aria-hidden="true" />
                  <span>Broken Target</span>
                </span>
              )}
              {item.hasDrift && (
                <span className="badge warn" title={item.driftSummary ?? "Drifted hook"}>
                  <AlertTriangle size={11} aria-hidden="true" />
                  <span>drift</span>
                </span>
              )}
            </div>
            {(eventName || matcher) && (
              <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                {eventName ?? "hook"}
                {matcher ? ` · matcher: ${matcher}` : ""}
              </div>
            )}
          </div>
        </td>
        <td>
          {tg ? (
            <span className="badge">{tg}</span>
          ) : (
            <span style={{ color: "var(--muted)" }}>—</span>
          )}
        </td>
        <td>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <HarnessIcon harnessId={item.harnessId} size={12} />
            <span>{item.harnessId}</span>
            {profile && <span className="badge ok">@{profile}</span>}
          </div>
        </td>
        <td>
          <span className="badge">{item.owningManager}</span>
        </td>
        <td className="wrap-cell">
          <div className="mono" style={{ fontSize: 11.5, wordBreak: "break-all" }}>
            {command}
          </div>
          {targetPath && (
            <div
              className="mono"
              style={{
                fontSize: 10.5,
                color: broken ? "var(--danger)" : "var(--muted)",
                marginTop: 2,
              }}
            >
              target: {targetPath} {broken ? "(missing)" : ""}
            </div>
          )}
        </td>
        <td
          className="mono"
          style={{
            fontSize: 11,
            color: "var(--muted)",
            maxWidth: 220,
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
          title={configPath}
        >
          {configPath}
        </td>
        <td
          className="sticky-actions-col"
          style={{ textAlign: "right" }}
          onClick={(e) => e.stopPropagation()}
        >
          <ActionMenu
            label={`Actions for hook ${item.name}`}
            items={[
              {
                id: "inspect",
                label: "Inspect details",
                icon: <FileText size={13} />,
                onSelect: () => onInspectHook(item),
              },
              {
                id: "disable",
                label: "Preview disable",
                icon: <PauseCircle size={13} />,
                onSelect: () => void openCleanupModal([toCleanupTarget(item)], "disable"),
              },
              {
                id: "reveal",
                label: "Open config in Finder",
                icon: <FolderOpen size={13} />,
                onSelect: () => void onRevealPath(configPath),
              },
              {
                id: "remove",
                label: "Preview remove",
                icon: <Trash2 size={13} />,
                tone: "danger",
                separatorBefore: true,
                onSelect: () => void openCleanupModal([toCleanupTarget(item)], "remove"),
              },
            ]}
          />
        </td>
      </tr>
    );
  };

  const renderTable = (items: readonly HookPrimitiveEntry[]) => (
    <div className="table-wrapper" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th scope="col" style={{ width: 32 }}>
              <input
                type="checkbox"
                aria-label="Select all visible hooks"
                checked={items.length > 0 && items.every((h) => selectedIds.has(h.id))}
                onChange={(e) => {
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) {
                      for (const h of items) next.add(h.id);
                    } else {
                      for (const h of items) next.delete(h.id);
                    }
                    return next;
                  });
                }}
                style={{ minBlockSize: "auto" }}
              />
            </th>
            <th scope="col">Hook / Event</th>
            <th scope="col">Tool Group</th>
            <th scope="col">Harness / Profile</th>
            <th scope="col">Manager</th>
            <th scope="col">Command &amp; Target</th>
            <th scope="col">Config File</th>
            <th scope="col" className="sticky-actions-col" style={{ textAlign: "right" }}>
              Actions
            </th>
          </tr>
        </thead>
        <tbody>{items.map(renderHookRow)}</tbody>
      </table>
    </div>
  );

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="panel" style={{ display: "grid", gap: 10, padding: "10px 14px" }}>
        <div className="filter-row">
          <div className="filter-group">
            <span className="filter-group-label">Health</span>
            <div className="chip-group" role="group" aria-label="Hook health filter">
              {(
                [
                  { id: "all", label: `All (${rawHooks.length})` },
                  { id: "broken", label: `Broken Target (${brokenCount})` },
                  { id: "drifted", label: "Drifted" },
                  { id: "manual", label: "Manual" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`btn ${hookHealthFilter === f.id ? "active-chip" : ""}`}
                  onClick={() => setHookHealthFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <FilterSelect
              ariaLabel="Group hooks by"
              value={groupBy}
              onValueChange={(v) => {
                setGroupBy(v as typeof groupBy);
                setCollapsedGroups(new Set());
              }}
              options={[
                { value: "toolGroup", label: "Group: Tool" },
                { value: "harness", label: "Group: Harness" },
                { value: "profile", label: "Group: Profile" },
                { value: "none", label: "Flat List" },
              ]}
            />
          </div>
        </div>

        <div className="filter-row">
          <div className="filter-group" style={{ flex: 1 }}>
            <span className="filter-group-label">Tool Group</span>
            <div className="chip-group" role="group" aria-label="Filter by tool group">
              <button
                type="button"
                className={`btn ${toolGroupFilter === "all" ? "active-chip" : ""}`}
                onClick={() => setToolGroupFilter("all")}
              >
                All Tools
              </button>
              {toolGroups.map((tg) => (
                <button
                  key={tg}
                  type="button"
                  className={`btn ${toolGroupFilter === tg ? "active-chip" : ""}`}
                  onClick={() => setToolGroupFilter(tg)}
                >
                  {tg}
                </button>
              ))}
            </div>
          </div>

          <div className="toolbar">
            {brokenCount > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  setSelectedIds(new Set(filteredHooks.filter(isHookBroken).map((h) => h.id)))
                }
              >
                <ShieldAlert size={12} aria-hidden="true" />
                <span>Select Broken</span>
              </button>
            )}
            {selectedHooks.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void openCleanupModal(selectedHooks.map(toCleanupTarget), "disable")
                  }
                >
                  <PauseCircle size={12} aria-hidden="true" />
                  <span>Disable ({selectedHooks.length})</span>
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() =>
                    void openCleanupModal(selectedHooks.map(toCleanupTarget), "remove")
                  }
                >
                  <Trash2 size={12} aria-hidden="true" />
                  <span>Remove ({selectedHooks.length})</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {filteredHooks.length === 0 ? (
        <div className="panel empty-state">No matching hooks discovered.</div>
      ) : groupedHooks ? (
        <div style={{ display: "grid", gap: 10 }}>
          {groupedHooks.map(([groupKey, items]) => {
            const isCollapsed = collapsedGroups.has(groupKey);
            const groupBroken = items.filter(isHookBroken).length;
            return (
              <section key={groupKey} className="panel" style={{ display: "grid", gap: 10 }}>
                <button
                  type="button"
                  className="source-group-toggle"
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
                    {groupBy === "harness" && <HarnessIcon harnessId={groupKey} size={14} />}
                    <h2 style={{ margin: 0 }}>{groupKey}</h2>
                  </div>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {groupBroken > 0 && <span className="badge danger">{groupBroken} broken</span>}
                    <span className="badge">{items.length} hooks</span>
                  </div>
                </button>
                {!isCollapsed && renderTable(items)}
              </section>
            );
          })}
        </div>
      ) : (
        renderTable(filteredHooks)
      )}

      <ModalDialog
        open={Boolean(cleanupState)}
        onOpenChange={(open) => {
          if (!open) setCleanupState(null);
        }}
        title={
          cleanupState?.req.mode === "disable" ? "Preview Hook Disable" : "Preview Hook Removal"
        }
        {...(cleanupState?.preview.summary ? { description: cleanupState.preview.summary } : {})}
        maxWidthClassName="max-w-[680px]"
        footer={
          cleanupState && (
            <>
              <button type="button" className="btn" onClick={() => setCleanupState(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={cleanupState.req.mode === "disable" ? "btn primary" : "btn danger"}
                disabled={
                  executing || (cleanupState.preview.requiresConfirmation && !confirmManual)
                }
                onClick={() => {
                  const req: HookCleanupRequest = {
                    ...cleanupState.req,
                    confirmManual,
                  };
                  setExecuting(true);
                  void onExecuteHookCleanup(req)
                    .then((res) => {
                      setCleanupState(null);
                      setSelectedIds(new Set());
                      onCleanupDone(res);
                    })
                    .finally(() => setExecuting(false));
                }}
              >
                <Check size={13} aria-hidden="true" />
                <span>
                  {executing
                    ? "Applying..."
                    : cleanupState.req.mode === "disable"
                      ? "Confirm Disable"
                      : "Confirm Remove"}
                </span>
              </button>
            </>
          )
        }
      >
        {cleanupState && (
          <div style={{ display: "grid", gap: 12 }}>
            {cleanupState.preview.items.map((item) => (
              <div
                key={item.hookId}
                className="panel"
                style={{ padding: "8px 10px", display: "grid", gap: 4 }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span
                    className={`badge ${
                      item.strategy === "blocked"
                        ? "danger"
                        : item.strategy === "manager-cli"
                          ? "ok"
                          : "warn"
                    }`}
                  >
                    {item.strategy}
                  </span>
                  <span className="mono" style={{ fontSize: 11.5 }}>
                    {item.hookId}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{item.description}</div>
                {item.backupPath && (
                  <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                    Backup: {item.backupPath}
                  </div>
                )}
              </div>
            ))}

            {cleanupState.preview.commands.length > 0 && (
              <div>
                <div className="nav-group-label" style={{ padding: 0 }}>
                  Planned Commands
                </div>
                <pre>
                  {cleanupState.preview.commands
                    .map((c) => `$ ${c.command} ${c.args.join(" ")}`)
                    .join("\n")}
                </pre>
              </div>
            )}

            {cleanupState.preview.pathChanges.length > 0 && (
              <div>
                <div className="nav-group-label" style={{ padding: 0 }}>
                  Config File Edits
                </div>
                <pre>
                  {cleanupState.preview.pathChanges
                    .map((p) => `[${p.operation}] ${p.path} — ${p.reason}`)
                    .join("\n")}
                </pre>
              </div>
            )}

            {cleanupState.preview.warnings.length > 0 && (
              <div className="badge warn">{cleanupState.preview.warnings.join(" ")}</div>
            )}

            {cleanupState.preview.requiresConfirmation && (
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  borderRadius: 4,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={confirmManual}
                  onChange={(e) => setConfirmManual(e.target.checked)}
                  style={{ minBlockSize: "auto" }}
                />
                <span>
                  I confirm modifying/removing these manual hook entries (backups will be created
                  first).
                </span>
              </label>
            )}
          </div>
        )}
      </ModalDialog>
      <ContextMenuPortal menu={contextMenu} onClose={closeContextMenu} />
    </div>
  );
}
