import type { HarnessDefinition, HarnessId } from "@harness-control/core";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { FilterSelect } from "@shared/components/ui/filter-select";
import { ModalDialog } from "@shared/components/ui/modal-dialog";
import type { HarnessProfile, HarnessProfileConfig } from "@shared/contracts/contracts";
import { AlertTriangle, CheckCircle2, FolderOpen, Plus, Trash2, UserCog } from "lucide-react";
import { useState } from "react";

export interface ProfilesManagerModalProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly profiles: readonly HarnessProfile[];
  readonly configured: readonly HarnessProfileConfig[];
  readonly harnesses: readonly HarnessDefinition[];
  readonly onSaveProfiles: (next: readonly HarnessProfileConfig[]) => Promise<void>;
  readonly onRevealPath: (path: string) => Promise<void>;
}

export function ProfilesManagerModal({
  open,
  onOpenChange,
  profiles,
  configured,
  harnesses,
  onSaveProfiles,
  onRevealPath,
}: ProfilesManagerModalProps) {
  const [harnessId, setHarnessId] = useState<HarnessId>("claude");
  const [name, setName] = useState("");
  const [profilePath, setProfilePath] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const harnessOptions =
    harnesses.length > 0
      ? harnesses.map((h) => ({ value: h.id, label: h.displayName }))
      : [
          { value: "claude", label: "Claude Code" },
          { value: "codex", label: "Codex" },
          { value: "gemini", label: "Gemini CLI" },
          { value: "cursor", label: "Cursor" },
          { value: "kiro", label: "Kiro" },
          { value: "pi", label: "Pi" },
        ];

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedPath = profilePath.trim();
    if (!trimmedName || !trimmedPath) {
      setError("Profile name and directory path are required.");
      return;
    }
    const duplicate = configured.some(
      (c) =>
        c.harnessId === harnessId &&
        (c.name.toLowerCase() === trimmedName.toLowerCase() || c.path === trimmedPath),
    );
    if (duplicate) {
      setError(`Profile "${trimmedName}" or path already configured for ${harnessId}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSaveProfiles([...configured, { harnessId, name: trimmedName, path: trimmedPath }]);
      setName("");
      setProfilePath("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveCustom = async (target: HarnessProfile) => {
    setSaving(true);
    setError(null);
    try {
      const next = configured.filter(
        (c) =>
          !(c.harnessId === target.harnessId && c.name === target.name && c.path === target.path),
      );
      await onSaveProfiles(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Harness Profiles"
      description="Auto-discovered, environment, and custom config directories (e.g. ~/.claude-konfio, CODEX_HOME)."
      maxWidthClassName="max-w-[820px]"
    >
      <div style={{ display: "grid", gap: 14 }}>
        {error && (
          <div className="banner error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <form
          onSubmit={(e) => void handleAdd(e)}
          className="panel"
          style={{ display: "grid", gap: 10, padding: 12 }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            <UserCog size={14} aria-hidden="true" />
            <span>Add Custom Profile Path</span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <FilterSelect
              ariaLabel="Harness for custom profile"
              value={harnessId}
              onValueChange={(v) => setHarnessId(v as HarnessId)}
              options={harnessOptions}
            />
            <input
              type="text"
              aria-label="Profile name"
              placeholder="Profile name (e.g. konfio)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: "1 1 140px" }}
            />
            <input
              type="text"
              aria-label="Profile directory path"
              placeholder="Path (e.g. ~/.claude-konfio)"
              value={profilePath}
              onChange={(e) => setProfilePath(e.target.value)}
              style={{ flex: "2 1 220px" }}
            />
            <button type="submit" className="btn primary" disabled={saving}>
              <Plus size={13} aria-hidden="true" />
              <span>{saving ? "Saving..." : "Add Profile"}</span>
            </button>
          </div>
        </form>

        <div className="table-wrapper" style={{ maxBlockSize: "42vh" }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Harness</th>
                <th scope="col">Profile</th>
                <th scope="col">Source</th>
                <th scope="col">Status</th>
                <th scope="col">Path</th>
                <th scope="col" style={{ textAlign: "right" }}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {profiles.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", color: "var(--muted)" }}>
                    No harness profiles detected yet.
                  </td>
                </tr>
              ) : (
                profiles.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <HarnessIcon harnessId={p.harnessId} size={13} />
                        <span>{p.harnessId}</span>
                      </span>
                    </td>
                    <td>
                      <strong>{p.name}</strong>
                    </td>
                    <td>
                      <span className={`badge ${p.source === "custom" ? "ok" : ""}`}>
                        {p.source}
                        {p.envVar ? ` (${p.envVar})` : ""}
                      </span>
                    </td>
                    <td>
                      {p.exists ? (
                        <span className="badge ok">
                          <CheckCircle2 size={11} aria-hidden="true" />
                          <span>exists</span>
                        </span>
                      ) : (
                        <span className="badge warn">
                          <AlertTriangle size={11} aria-hidden="true" />
                          <span>missing</span>
                        </span>
                      )}
                    </td>
                    <td
                      className="mono"
                      style={{ maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis" }}
                      title={p.path}
                    >
                      {p.path}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <div style={{ display: "inline-flex", gap: 6 }}>
                        {p.exists && (
                          <button
                            type="button"
                            className="btn"
                            aria-label={`Open ${p.name} in Finder`}
                            onClick={() => void onRevealPath(p.path)}
                          >
                            <FolderOpen size={12} aria-hidden="true" />
                          </button>
                        )}
                        {p.source === "custom" && (
                          <button
                            type="button"
                            className="btn danger"
                            disabled={saving}
                            aria-label={`Remove custom profile ${p.name}`}
                            onClick={() => void handleRemoveCustom(p)}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </ModalDialog>
  );
}
