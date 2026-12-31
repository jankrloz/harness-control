import { ContextMenuPortal, useContextMenu } from "@shared/components/ui/context-menu";
import { ModalDialog } from "@shared/components/ui/modal-dialog";
import type {
  NotificationItem,
  NotificationKind,
  OutdatedNotification,
} from "@shared/contracts/contracts";
import {
  AlertTriangle,
  ArrowUpCircle,
  Bell,
  Check,
  CheckCheck,
  Copy,
  ExternalLink,
  Link2Off,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export interface NotificationsCenterProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly notifications: OutdatedNotification | null;
  readonly rescanning: boolean;
  readonly initialKindFilter?: NotificationKind | "all";
  readonly onRescan: () => Promise<void>;
  readonly onAcknowledge: (req: { ids?: string[]; all?: boolean }) => Promise<void>;
  readonly onInspectItem: (item: NotificationItem) => void;
  readonly onUpgradeItem: (item: NotificationItem) => void;
}

type KindFilter = "all" | NotificationKind;

export function NotificationsCenterButton({
  notifications,
  onClick,
}: {
  readonly notifications: OutdatedNotification | null;
  readonly onClick: () => void;
}) {
  const unread = notifications?.unreadCount ?? 0;
  const total = notifications?.totalCount ?? 0;
  const badgeCount = unread > 0 ? unread : total;

  return (
    <button
      type="button"
      className={`btn ${unread > 0 ? "active-chip" : ""}`}
      aria-label={`Notifications and outdated status (${unread} unread, ${total} total)`}
      onClick={onClick}
    >
      <Bell size={13} aria-hidden="true" />
      <span>Alerts</span>
      {badgeCount > 0 && (
        <span className={`badge ${unread > 0 ? "warn" : ""}`} style={{ padding: "0 5px" }}>
          {badgeCount}
        </span>
      )}
    </button>
  );
}

export function NotificationsCenterDrawer({
  open,
  onOpenChange,
  notifications,
  rescanning,
  initialKindFilter,
  onRescan,
  onAcknowledge,
  onInspectItem,
  onUpgradeItem,
}: NotificationsCenterProps) {
  const [kindFilter, setKindFilter] = useState<KindFilter>(initialKindFilter ?? "all");
  const [showAcknowledged, setShowAcknowledged] = useState(false);
  const { menu: contextMenu, openContextMenu, closeContextMenu } = useContextMenu();

  useEffect(() => {
    if (open && initialKindFilter) {
      setKindFilter(initialKindFilter);
    }
  }, [initialKindFilter, open]);

  const items = useMemo(() => {
    const raw = notifications?.items ?? [];
    return raw.filter((item) => {
      if (!showAcknowledged && item.acknowledged) return false;
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      return true;
    });
  }, [kindFilter, notifications, showAcknowledged]);

  const kindTabs: readonly { id: KindFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: notifications?.totalCount ?? 0 },
    {
      id: "outdated-skill",
      label: "Outdated Skills",
      count: notifications?.outdatedSkillsCount ?? 0,
    },
    { id: "outdated-apm", label: "Outdated APM", count: notifications?.outdatedApmCount ?? 0 },
    { id: "broken-hook", label: "Broken Hooks", count: notifications?.brokenHooksCount ?? 0 },
    {
      id: "broken-symlink",
      label: "Broken Links",
      count: notifications?.brokenSymlinksCount ?? 0,
    },
  ];

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Notifications & Outdated Center"
      description={
        notifications
          ? `${notifications.unreadCount} unread · ${notifications.outdatedSkillsCount} outdated skills · ${notifications.outdatedApmCount} outdated APM · ${notifications.brokenHooksCount} broken hooks`
          : "Outdated skills, APM dependencies, and broken hooks detected by the background daemon."
      }
      maxWidthClassName="max-w-[820px]"
    >
      <div style={{ display: "grid", gap: 12 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <div className="chip-group" role="tablist" aria-label="Notification type filter">
            {kindTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                className={`btn ${kindFilter === t.id ? "active-chip" : ""}`}
                aria-selected={kindFilter === t.id}
                onClick={() => setKindFilter(t.id)}
              >
                <span>{t.label}</span>
                <span className="count-pill">{t.count}</span>
              </button>
            ))}
          </div>
          <div className="toolbar">
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                color: "var(--muted)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={showAcknowledged}
                onChange={(e) => setShowAcknowledged(e.target.checked)}
                style={{ minBlockSize: "auto" }}
              />
              <span>Show acked</span>
            </label>
            <button
              type="button"
              className="btn"
              disabled={rescanning}
              onClick={() => void onRescan()}
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>{rescanning ? "Rescanning..." : "Rescan"}</span>
            </button>
            {(notifications?.unreadCount ?? 0) > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => void onAcknowledge({ all: true })}
              >
                <CheckCheck size={12} aria-hidden="true" />
                <span>Ack All</span>
              </button>
            )}
          </div>
        </div>

        {items.length === 0 ? (
          <div className="panel empty-state" style={{ padding: "24px 16px" }}>
            <Check size={18} aria-hidden="true" />
            <div>
              {notifications && notifications.totalCount > 0 && !showAcknowledged
                ? "All matching alerts are acknowledged."
                : "No outdated skills, outdated APM dependencies, or broken hooks detected."}
            </div>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {items.map((item) => {
              const isUpgradeable = item.kind === "outdated-skill" || item.kind === "outdated-apm";
              return (
                <div
                  key={item.id}
                  className="panel"
                  onContextMenu={(e) =>
                    openContextMenu(e, [
                      {
                        id: "inspect",
                        label: "Inspect",
                        icon:
                          item.kind === "broken-hook" ? (
                            <Wrench size={13} />
                          ) : (
                            <ExternalLink size={13} />
                          ),
                        onSelect: () => {
                          onInspectItem(item);
                          onOpenChange(false);
                        },
                      },
                      ...(isUpgradeable
                        ? [
                            {
                              id: "upgrade",
                              label: "Upgrade",
                              icon: <ArrowUpCircle size={13} />,
                              onSelect: () => onUpgradeItem(item),
                            },
                          ]
                        : []),
                      ...(!item.acknowledged
                        ? [
                            {
                              id: "ack",
                              label: "Acknowledge",
                              icon: <Check size={13} />,
                              onSelect: () => void onAcknowledge({ ids: [item.id] }),
                            },
                          ]
                        : []),
                      ...(item.path
                        ? [
                            {
                              id: "copy-path",
                              label: "Copy Path",
                              icon: <Copy size={13} />,
                              separatorBefore: true,
                              onSelect: () => void navigator.clipboard?.writeText(item.path!),
                            },
                          ]
                        : []),
                    ])
                  }
                  style={{
                    padding: "10px 12px",
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 12,
                    opacity: item.acknowledged ? 0.65 : 1,
                  }}
                >
                  <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}
                    >
                      {item.severity === "error" ? (
                        <span className="badge danger">
                          <Link2Off size={11} aria-hidden="true" />
                          <span>{item.kind}</span>
                        </span>
                      ) : item.severity === "warning" ? (
                        <span className="badge warn">
                          <AlertTriangle size={11} aria-hidden="true" />
                          <span>{item.kind}</span>
                        </span>
                      ) : (
                        <span className="badge">{item.kind}</span>
                      )}
                      <strong>{item.title || item.itemName}</strong>
                      {item.harnessId && <span className="badge">{item.harnessId}</span>}
                      {item.profile && <span className="badge ok">@{item.profile}</span>}
                      {item.currentVersion && item.latestVersion && (
                        <span className="mono badge">
                          {item.currentVersion} → {item.latestVersion}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>{item.message}</div>
                    {item.path && (
                      <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                        {item.path}
                      </div>
                    )}
                  </div>

                  <div className="toolbar" style={{ flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        onInspectItem(item);
                        onOpenChange(false);
                      }}
                    >
                      {item.kind === "broken-hook" ? (
                        <Wrench size={12} aria-hidden="true" />
                      ) : (
                        <ExternalLink size={12} aria-hidden="true" />
                      )}
                      <span>Inspect</span>
                    </button>
                    {isUpgradeable && (
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => onUpgradeItem(item)}
                      >
                        <ArrowUpCircle size={12} aria-hidden="true" />
                        <span>Upgrade</span>
                      </button>
                    )}
                    {!item.acknowledged && (
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Acknowledge ${item.itemName}`}
                        onClick={() => void onAcknowledge({ ids: [item.id] })}
                      >
                        <Check size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <ContextMenuPortal menu={contextMenu} onClose={closeContextMenu} />
    </ModalDialog>
  );
}
