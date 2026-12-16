import { daemonClient } from "@shared/api/daemon-client";
import { CopyableText } from "@shared/components/CopyableText";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import type {
  HookPrimitiveEntry,
  PrimitiveActionRequest,
  PrimitiveTabId,
  SelectedPrimitive,
} from "@shared/contracts/contracts";
import { navigateWithTransition } from "@shared/lib/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpCircle,
  Boxes,
  FolderGit2,
  FolderOpen,
  Globe,
  Trash2,
} from "lucide-react";

export interface PrimitiveDetailViewProps {
  readonly primitive: SelectedPrimitive;
  readonly primitiveTab: PrimitiveTabId;
  readonly onBack: () => void;
  readonly onOpenPrimitiveAction: (req: PrimitiveActionRequest) => Promise<void>;
}

export function PrimitiveDetailView({
  primitive,
  primitiveTab,
  onBack,
  onOpenPrimitiveAction,
}: PrimitiveDetailViewProps) {
  const triggerAction = (action: "upgrade" | "migrate-to-apm" | "remove") => {
    const firstExp = primitive.exposures[0];
    void onOpenPrimitiveAction({
      action,
      kind: primitive.kind,
      name: primitive.name,
      owningManager: primitive.owningManager,
      scope: primitive.scope,
      ...(firstExp?.harnessId ? { harnessId: firstExp.harnessId } : {}),
      ...(firstExp?.path ? { path: firstExp.path } : {}),
    });
  };

  return (
    <section
      className="panel"
      aria-labelledby="detail-heading"
      style={{ display: "grid", gap: 14 }}
    >
      <div className="topbar" style={{ paddingBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="btn"
            onClick={() => navigateWithTransition(onBack, "list-heading")}
          >
            <ArrowLeft size={13} aria-hidden="true" />
            <span>{primitiveTab.toUpperCase()}</span>
          </button>
          <div style={{ minWidth: 0 }}>
            <h1
              id="detail-heading"
              tabIndex={-1}
              className="detail-heading"
              style={{ margin: 0, fontSize: 18 }}
            >
              {primitive.name}
            </h1>
            <div className="mono" style={{ color: "var(--muted)", fontSize: 12 }}>
              {primitive.kind.toUpperCase()} · {primitive.owningManager} · {primitive.scope} ·{" "}
              {primitive.estimatedTokens.toLocaleString()} est. tokens
            </div>
          </div>
        </div>
        <div className="toolbar">
          <button type="button" className="btn" onClick={() => triggerAction("upgrade")}>
            <ArrowUpCircle size={13} aria-hidden="true" />
            <span>Upgrade</span>
          </button>
          {primitive.owningManager !== "apm" && (
            <button type="button" className="btn" onClick={() => triggerAction("migrate-to-apm")}>
              <Boxes size={13} aria-hidden="true" />
              <span>Migrate to APM</span>
            </button>
          )}
          <button type="button" className="btn danger" onClick={() => triggerAction("remove")}>
            <Trash2 size={13} aria-hidden="true" />
            <span>Remove</span>
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gap: 14 }}>
        {primitive.hasDrift && (
          <div
            className="panel"
            style={{
              padding: "8px 12px",
              borderColor: "var(--warn)",
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12.5,
            }}
          >
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{primitive.driftSummary ?? "Differing configurations across harnesses"}</span>
          </div>
        )}

        {"commandOrUrl" in primitive && (
          <div>
            <div className="nav-group-label" style={{ padding: 0, marginBottom: 4 }}>
              Endpoint / Command ({primitive.transport})
            </div>
            <CopyableText text={primitive.commandOrUrl} maxWidth="100%" />
          </div>
        )}

        {"hook" in primitive &&
          (primitive as HookPrimitiveEntry).hook &&
          (() => {
            const hk = (primitive as HookPrimitiveEntry).hook!;
            return (
              <div className="panel" style={{ display: "grid", gap: 8, padding: 12 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <span className="badge">{hk.event}</span>
                  {hk.matcher && <span className="badge">matcher: {hk.matcher}</span>}
                  {hk.toolGroup && <span className="badge ok">{hk.toolGroup}</span>}
                  {hk.profile && <span className="badge">@{hk.profile}</span>}
                  {(hk.broken || hk.targetExists === false) && (
                    <span className="badge danger">Broken Target</span>
                  )}
                </div>
                <div>
                  <div className="nav-group-label" style={{ padding: 0, marginBottom: 4 }}>
                    Command
                  </div>
                  <CopyableText text={hk.command} maxWidth="100%" />
                </div>
                {hk.targetPath && (
                  <div
                    className="mono"
                    style={{
                      fontSize: 12,
                      color: hk.targetExists === false ? "var(--danger)" : "var(--muted)",
                    }}
                  >
                    Target path: {hk.targetPath}{" "}
                    {hk.targetExists === false ? "(missing on disk)" : "(exists)"}
                  </div>
                )}
                {hk.configPath && (
                  <div className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                    Config: {hk.configPath}
                  </div>
                )}
              </div>
            );
          })()}

        <div>
          <div className="nav-group-label" style={{ padding: 0, marginBottom: 6 }}>
            Installed On ({primitive.exposures.length})
          </div>
          {(["global", "project"] as const).map((scopeKey) => {
            const scopeItems = primitive.exposures.filter((e) => e.scope === scopeKey);
            if (scopeItems.length === 0) return null;
            return (
              <div key={scopeKey} style={{ marginBottom: 10 }}>
                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    fontSize: 11,
                    fontWeight: 600,
                    color: "var(--muted)",
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    marginBottom: 4,
                  }}
                >
                  {scopeKey === "global" ? (
                    <Globe size={11} aria-hidden="true" />
                  ) : (
                    <FolderGit2 size={11} aria-hidden="true" />
                  )}
                  <span>
                    {scopeKey === "global" ? "Global" : "Project"} ({scopeItems.length})
                  </span>
                </div>
                <div style={{ display: "grid", gap: 6 }}>
                  {scopeItems.map((exp, idx) => {
                    const linkLabel = exp.linkType ?? "config";
                    return (
                      <div
                        key={`${exp.harnessId}-${exp.path}-${idx}`}
                        className="panel"
                        style={{
                          padding: "8px 10px",
                          display: "grid",
                          gap: 4,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            flexWrap: "wrap",
                          }}
                        >
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <HarnessIcon harnessId={exp.harnessId} size={13} />
                            <strong style={{ fontSize: 12.5 }}>{exp.harnessId}</strong>
                            <span
                              className={`badge ${
                                linkLabel === "symlink" ? "ok" : linkLabel === "copy" ? "warn" : ""
                              }`}
                            >
                              {linkLabel}
                            </span>
                          </span>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              minWidth: 0,
                            }}
                          >
                            <CopyableText text={exp.path} maxWidth={280} />
                            <button
                              type="button"
                              className="icon-ghost-btn"
                              title={`Open in Finder: ${exp.path}`}
                              aria-label={`Open in Finder: ${exp.path}`}
                              onClick={() => void daemonClient.revealPath(exp.path)}
                            >
                              <FolderOpen size={12} aria-hidden="true" />
                            </button>
                          </span>
                        </div>
                        {exp.detail && (
                          <div
                            className="mono"
                            style={{
                              fontSize: 11.5,
                              color: "var(--muted)",
                              wordBreak: "break-all",
                            }}
                          >
                            {exp.detail}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
