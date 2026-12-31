import type { HarnessManagerConfig } from "@harness-control/core";
import { ModalDialog } from "@shared/components/ui/modal-dialog";
import type { ThemeMode } from "@shared/contracts/contracts";
import {
  getLaunchAtLogin,
  isDesktopApp,
  restartDesktopDaemon,
  sendTestDesktopNotification,
  setLaunchAtLogin,
} from "@shared/lib/desktop-bridge";
import { Bell, Monitor, Moon, Plus, RefreshCw, Sun, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

export interface SettingsModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly theme: ThemeMode;
  readonly onThemeChange: (theme: ThemeMode) => void;
  readonly onLoadConfig: () => Promise<HarnessManagerConfig>;
  readonly onSaveConfig: (patch: Partial<HarnessManagerConfig>) => Promise<HarnessManagerConfig>;
  readonly onStatusMessage: (message: string) => void;
}

export function SettingsModal({
  open,
  onOpenChange,
  theme,
  onThemeChange,
  onLoadConfig,
  onSaveConfig,
  onStatusMessage,
}: SettingsModalProps) {
  const inDesktop = isDesktopApp();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [workspaceRoots, setWorkspaceRoots] = useState<string[]>([]);
  const [newRoot, setNewRoot] = useState("");
  const [maxScanDepth, setMaxScanDepth] = useState(4);
  const [scanIntervalMinutes, setScanIntervalMinutes] = useState(30);
  const [checkRemoteUpdates, setCheckRemoteUpdates] = useState(false);
  const [desktopNotificationsEnabled, setDesktopNotificationsEnabled] = useState(true);
  const [notifyOnOutdated, setNotifyOnOutdated] = useState(true);
  const [notifyOnBrokenHooks, setNotifyOnBrokenHooks] = useState(true);
  const [notifyOnBrokenSymlinks, setNotifyOnBrokenSymlinks] = useState(false);
  const [launchAtLogin, setLaunchAtLoginState] = useState(false);
  const [restartingDaemon, setRestartingDaemon] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void onLoadConfig()
      .then((cfg) => {
        if (cancelled) return;
        setWorkspaceRoots([...cfg.workspaceRoots]);
        setMaxScanDepth(cfg.maxScanDepth ?? 4);
        setScanIntervalMinutes(cfg.daemonScanIntervalMinutes ?? 30);
        setCheckRemoteUpdates(Boolean(cfg.checkRemoteUpdates));
        setDesktopNotificationsEnabled(cfg.desktopNotificationsEnabled !== false);
        setNotifyOnOutdated(cfg.notifyOnOutdated !== false);
        setNotifyOnBrokenHooks(cfg.notifyOnBrokenHooks !== false);
        setNotifyOnBrokenSymlinks(Boolean(cfg.notifyOnBrokenSymlinks));
      })
      .catch(() => {
        if (!cancelled) onStatusMessage("Failed to load settings from daemon.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    if (inDesktop) {
      void getLaunchAtLogin().then((enabled) => {
        if (!cancelled) setLaunchAtLoginState(enabled);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [inDesktop, onLoadConfig, onStatusMessage, open]);

  const addRoot = () => {
    const trimmed = newRoot.trim();
    if (!trimmed || workspaceRoots.includes(trimmed)) return;
    setWorkspaceRoots((prev) => [...prev, trimmed]);
    setNewRoot("");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await onSaveConfig({
        workspaceRoots,
        maxScanDepth: Math.max(1, Math.min(8, Math.round(maxScanDepth))),
        daemonScanIntervalMinutes: Math.max(1, Math.min(1440, Math.round(scanIntervalMinutes))),
        checkRemoteUpdates,
        desktopNotificationsEnabled,
        notifyOnOutdated,
        notifyOnBrokenHooks,
        notifyOnBrokenSymlinks,
      });
      setWorkspaceRoots([...saved.workspaceRoots]);
      onStatusMessage("Settings saved.");
      onOpenChange(false);
    } catch (err) {
      onStatusMessage(
        `Failed to save settings: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Settings"
      description="Configure workspace scanning, notification preferences, and desktop app behavior."
      maxWidthClassName="max-w-[640px]"
      footer={
        <>
          <button type="button" className="btn" onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={loading || saving}
            onClick={() => void handleSave()}
          >
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </>
      }
    >
      {loading ? (
        <div style={{ display: "grid", gap: 10 }}>
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      ) : (
        <div style={{ display: "grid", gap: 18 }}>
          <section className="panel" style={{ padding: 14, display: "grid", gap: 10 }}>
            <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>Scanning & Workspaces</h3>
            <div style={{ display: "grid", gap: 6 }}>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>Workspace roots</span>
              {workspaceRoots.map((root) => (
                <div
                  key={root}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "6px 8px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                  }}
                >
                  <span className="mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
                    {root}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    aria-label={`Remove ${root}`}
                    onClick={() => setWorkspaceRoots((prev) => prev.filter((r) => r !== root))}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  type="text"
                  className="search-input"
                  placeholder="/path/to/workspace"
                  value={newRoot}
                  onChange={(e) => setNewRoot(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addRoot();
                    }
                  }}
                />
                <button type="button" className="btn" onClick={addRoot}>
                  <Plus size={12} aria-hidden="true" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
                <span>Max scan depth (1–8)</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={maxScanDepth}
                  onChange={(e) => setMaxScanDepth(Number(e.target.value))}
                  className="search-input"
                />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
                <span>Background scan interval (min)</span>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={scanIntervalMinutes}
                  onChange={(e) => setScanIntervalMinutes(Number(e.target.value))}
                  className="search-input"
                />
              </label>
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={checkRemoteUpdates}
                onChange={(e) => setCheckRemoteUpdates(e.target.checked)}
                style={{ minBlockSize: "auto" }}
              />
              <span>Check remote Git updates during scans (slower, network)</span>
            </label>
          </section>

          <section className="panel" style={{ padding: 14, display: "grid", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Bell size={13} aria-hidden="true" />
              <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>Notifications</h3>
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12.5,
                cursor: "pointer",
                fontWeight: 500,
              }}
            >
              <input
                type="checkbox"
                checked={desktopNotificationsEnabled}
                onChange={(e) => setDesktopNotificationsEnabled(e.target.checked)}
                style={{ minBlockSize: "auto" }}
              />
              <span>Enable Desktop Notifications</span>
            </label>

            <div
              style={{
                display: "grid",
                gap: 6,
                paddingLeft: 20,
                opacity: desktopNotificationsEnabled ? 1 : 0.5,
              }}
            >
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  disabled={!desktopNotificationsEnabled}
                  checked={notifyOnOutdated}
                  onChange={(e) => setNotifyOnOutdated(e.target.checked)}
                  style={{ minBlockSize: "auto" }}
                />
                <span>Outdated skills & APM dependencies</span>
              </label>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  disabled={!desktopNotificationsEnabled}
                  checked={notifyOnBrokenHooks}
                  onChange={(e) => setNotifyOnBrokenHooks(e.target.checked)}
                  style={{ minBlockSize: "auto" }}
                />
                <span>Broken hook targets</span>
              </label>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  disabled={!desktopNotificationsEnabled}
                  checked={notifyOnBrokenSymlinks}
                  onChange={(e) => setNotifyOnBrokenSymlinks(e.target.checked)}
                  style={{ minBlockSize: "auto" }}
                />
                <span>Broken skill symlinks</span>
              </label>
            </div>

            {inDesktop && (
              <div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    void sendTestDesktopNotification().then((sent) => {
                      onStatusMessage(
                        sent
                          ? "Test notification dispatched."
                          : "Desktop notification bridge unavailable.",
                      );
                    });
                  }}
                >
                  <Bell size={12} aria-hidden="true" />
                  <span>Send Test Notification</span>
                </button>
              </div>
            )}
          </section>

          <section className="panel" style={{ padding: 14, display: "grid", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Monitor size={13} aria-hidden="true" />
              <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>Desktop & Appearance</h3>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span style={{ fontSize: 12.5 }}>Theme</span>
              <div className="chip-group" role="group" aria-label="Theme mode">
                <button
                  type="button"
                  className={`btn ${theme === "dark" ? "active-chip" : ""}`}
                  aria-pressed={theme === "dark"}
                  onClick={() => onThemeChange("dark")}
                >
                  <Moon size={12} aria-hidden="true" />
                  <span>Dark</span>
                </button>
                <button
                  type="button"
                  className={`btn ${theme === "light" ? "active-chip" : ""}`}
                  aria-pressed={theme === "light"}
                  onClick={() => onThemeChange("light")}
                >
                  <Sun size={12} aria-hidden="true" />
                  <span>Light</span>
                </button>
              </div>
            </div>

            {inDesktop && (
              <>
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 12.5,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={launchAtLogin}
                    onChange={(e) => {
                      const next = e.target.checked;
                      void setLaunchAtLogin(next).then((applied) => {
                        setLaunchAtLoginState(applied);
                        onStatusMessage(
                          applied ? "Launch at Login enabled." : "Launch at Login disabled.",
                        );
                      });
                    }}
                    style={{ minBlockSize: "auto" }}
                  />
                  <span>Launch at Login</span>
                </label>

                <div>
                  <button
                    type="button"
                    className="btn"
                    disabled={restartingDaemon}
                    onClick={() => {
                      setRestartingDaemon(true);
                      void restartDesktopDaemon()
                        .then(() => onStatusMessage("Daemon restart requested."))
                        .finally(() => {
                          setTimeout(() => setRestartingDaemon(false), 1200);
                        });
                    }}
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    <span>{restartingDaemon ? "Restarting..." : "Restart Daemon"}</span>
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </ModalDialog>
  );
}
