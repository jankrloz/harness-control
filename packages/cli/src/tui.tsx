import type {
  ActionResult,
  ApmSnapshot,
  CleanupActionChoice,
  CleanupCandidate,
  CleanupPreviewResponse,
  CleanupQueueItem,
  DryRunPreview,
  OutdatedNotification,
  PrimitiveEntry,
  PrimitiveKind,
  PrimitivesSnapshot,
  RemoveTargetScope,
  SessionDetail,
  SessionSummary,
  SkillRecord,
} from "@harness-control/core";
import type {
  DaemonClient,
  DaemonStatus,
  HooksResponse,
  InventoryResponse,
  ProfilesResponse,
} from "@harness-control/server";
import {
  render,
  useCallback,
  useEffect,
  useKeymap,
  useMemo,
  useState,
  useTerminalSize,
} from "@termuijs/jsx";
import { getLaunchAgentStatus, toHookCleanupTarget } from "./daemon-bridge.js";

type PrimitiveTabKind = Exclude<PrimitiveKind, "skill"> | "apm";

type ModuleId =
  | "overview"
  | "skills"
  | "sessions"
  | "primitives"
  | "tokens"
  | "projects"
  | "sources"
  | "cleanup"
  | "daemon";
type FilterMode = "all" | "broken" | "drift" | "updates";
type SortMode = "name" | "desc" | "full" | "projects";

const MODULES: readonly { id: ModuleId; key: string; label: string; group: string }[] = [
  { id: "overview", key: "1", label: "Overview", group: "MONITOR" },
  { id: "sessions", key: "2", label: "Sessions", group: "MONITOR" },
  { id: "tokens", key: "3", label: "Tokens", group: "MONITOR" },
  { id: "skills", key: "4", label: "Skills", group: "PRIMITIVES" },
  { id: "primitives", key: "5", label: "Primitives", group: "PRIMITIVES" },
  { id: "cleanup", key: "6", label: "Cleanup", group: "MAINTAIN" },
  { id: "projects", key: "7", label: "Projects", group: "MAINTAIN" },
  { id: "sources", key: "8", label: "Sources", group: "MAINTAIN" },
  { id: "daemon", key: "9", label: "Daemon", group: "MAINTAIN" },
];

const SORT_CYCLE: readonly SortMode[] = ["name", "desc", "full", "projects"];

interface TuiProps {
  readonly client: DaemonClient;
  readonly initialData?: InventoryResponse;
  readonly initialStatus?: DaemonStatus | null;
}

function PreviewModal({
  preview,
  onConfirm,
  onCancel,
}: {
  readonly preview: DryRunPreview;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  useKeymap([
    { key: "y", action: onConfirm },
    { key: "return", action: onConfirm },
    { key: "n", action: onCancel },
    { key: "escape", action: onCancel },
  ]);

  return (
    <box border="round" borderColor="yellow" padding={1} flexDirection="column" width="100%">
      <text bold color="yellow">
        DRY-RUN PREVIEW: {preview.summary}
      </text>
      {preview.commands.length > 0 && (
        <box flexDirection="column">
          <text bold>Commands:</text>
          {preview.commands.map((c, i) => (
            <text key={i} color="cyan">
              $ {c.command} {c.args.join(" ")} {c.cwd ? `(cwd: ${c.cwd})` : ""}
            </text>
          ))}
        </box>
      )}
      {preview.pathChanges.length > 0 && (
        <box flexDirection="column">
          <text bold>Path changes:</text>
          {preview.pathChanges.map((p, i) => (
            <text key={i} color="magenta">
              [{p.operation}] {p.path} {p.target ? `-> ${p.target}` : ""}
            </text>
          ))}
        </box>
      )}
      {preview.warnings.length > 0 && (
        <box flexDirection="column">
          {preview.warnings.map((w, i) => (
            <text key={i} color="red">
              ! {w}
            </text>
          ))}
        </box>
      )}
      <text dim>Press [y/Enter] to execute or [n/Esc] to cancel</text>
    </box>
  );
}

function HarnessManagerTui({ client, initialData, initialStatus }: TuiProps) {
  const [data, setData] = useState<InventoryResponse | null>(initialData ?? null);
  const [daemonStatus, setDaemonStatus] = useState<DaemonStatus | null>(initialStatus ?? null);
  const [cleanupCandidates, setCleanupCandidates] = useState<readonly CleanupCandidate[]>([]);
  const [cleanupIdx, setCleanupIdx] = useState(0);
  const [cleanupDecisions, setCleanupDecisions] = useState<
    Record<
      string,
      { selected: boolean; action: CleanupActionChoice; targetScope: RemoveTargetScope }
    >
  >({});
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleId>("overview");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [sortMode, setSortMode] = useState<SortMode>("name");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [pendingPreview, setPendingPreview] = useState<{
    preview: DryRunPreview;
    execute: () => Promise<ActionResult>;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
  const [sessionIdx, setSessionIdx] = useState(0);
  const [selectedSessionDetail, setSelectedSessionDetail] = useState<SessionDetail | null>(null);
  const [primitives, setPrimitives] = useState<PrimitivesSnapshot | null>(null);
  const [hooksData, setHooksData] = useState<HooksResponse | null>(null);
  const [apmData, setApmData] = useState<ApmSnapshot | null>(null);
  const [profilesData, setProfilesData] = useState<ProfilesResponse | null>(null);
  const [notifications, setNotifications] = useState<OutdatedNotification | null>(null);
  const [primitiveKind, setPrimitiveKind] = useState<PrimitiveTabKind>("mcp");
  const [primitiveIdx, setPrimitiveIdx] = useState(0);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);

  const load = useCallback(
    async (refresh = false) => {
      try {
        setError(null);
        const [res, status, prims, sess, hooks, apm, profs, notifs] = await Promise.all([
          client.getInventory(refresh),
          client.getStatus(),
          client.getPrimitives(refresh).catch(() => null),
          client.getSessions().catch(() => ({ sessions: [] as SessionSummary[], total: 0 })),
          client.getHooks(refresh ? { refresh: true } : {}).catch(() => null),
          client.getApm(refresh ? { refresh: true } : {}).catch(() => null),
          client.getProfiles().catch(() => null),
          client.getNotifications(refresh).catch(() => null),
        ]);
        setData(res);
        setDaemonStatus(status);
        if (prims) setPrimitives(prims);
        setSessions(sess.sessions);
        if (hooks) setHooksData(hooks);
        if (apm) setApmData(apm);
        if (profs) setProfilesData(profs);
        if (notifs) setNotifications(notifs);
      } catch (err) {
        setDaemonStatus(null);
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [client],
  );

  useEffect(() => {
    void load(false);
    const timer = setInterval(() => {
      void client.getStatus().then(setDaemonStatus);
    }, 5000);
    return () => clearInterval(timer);
  }, [client, load]);

  const skills: readonly SkillRecord[] = useMemo(() => {
    const raw = data?.snapshot.skills ?? [];
    const filtered = raw.filter((s) => {
      if (filterMode === "broken") return s.hasBrokenLinks;
      if (filterMode === "drift") return s.hasDrift;
      if (filterMode === "updates") return s.provenance.updateStatus.updateAvailable;
      return true;
    });

    return [...filtered].sort((a, b) => {
      switch (sortMode) {
        case "desc":
          return b.tokens.descriptionTokens - a.tokens.descriptionTokens;
        case "full":
          return b.tokens.fullTokens - a.tokens.fullTokens;
        case "projects":
          return b.projectCount - a.projectCount;
        case "name":
        default:
          return a.name.localeCompare(b.name);
      }
    });
  }, [data, filterMode, sortMode]);

  const size = useTerminalSize();
  const termRows = size.rows > 0 ? size.rows : process.stdout.rows || 24;
  const pageSize = Math.max(6, termRows - 14);
  const clampedIdx = Math.min(selectedIdx, Math.max(skills.length - 1, 0));
  const selectedSkill = skills[clampedIdx];
  const windowStart = Math.max(
    0,
    Math.min(clampedIdx - Math.floor(pageSize / 2), Math.max(0, skills.length - pageSize)),
  );
  const visibleSkills = skills.slice(windowStart, windowStart + pageSize);

  useEffect(() => {
    if (!data) return;
    void client
      .getCleanupPlan(false)
      .then((plan) => {
        setCleanupCandidates(plan.candidates);
        setCleanupDecisions((prev) => {
          const next: typeof prev = {};
          for (const c of plan.candidates) {
            const k = `${c.category}:${c.skillId}`;
            next[k] = prev[k] ?? {
              selected: c.category === "duplicates" && c.recommendedAction !== "skip",
              action: c.recommendedAction,
              targetScope: c.recommendedScope,
            };
          }
          return next;
        });
      })
      .catch(() => undefined);
  }, [data, client]);

  const cleanupQueue: readonly CleanupQueueItem[] = useMemo(() => {
    const items: CleanupQueueItem[] = [];
    for (const c of cleanupCandidates) {
      const dec = cleanupDecisions[`${c.category}:${c.skillId}`];
      if (!dec || !dec.selected || dec.action === "skip") continue;
      items.push({
        skillId: c.skillId,
        category: c.category,
        action: dec.action,
        ...(dec.action === "remove" ? { targetScope: dec.targetScope } : {}),
      });
    }
    return items;
  }, [cleanupCandidates, cleanupDecisions]);

  useEffect(() => {
    if (activeModule !== "cleanup") return;
    void client
      .previewCleanup(cleanupQueue)
      .then(setCleanupPreview)
      .catch(() => undefined);
  }, [activeModule, cleanupQueue, client]);

  const hookEntries: readonly PrimitiveEntry[] = useMemo(
    () => hooksData?.hooks ?? primitives?.hooks ?? [],
    [hooksData, primitives],
  );

  const primitiveCount = useMemo(() => {
    if (primitiveKind === "mcp") return primitives?.mcpServers.length ?? 0;
    if (primitiveKind === "hook") return hookEntries.length;
    if (primitiveKind === "command") return primitives?.commands.length ?? 0;
    if (primitiveKind === "lsp") return primitives?.lsps.length ?? 0;
    if (primitiveKind === "prompt") return primitives?.prompts.length ?? 0;
    return apmData?.manifests.length ?? 0;
  }, [primitiveKind, primitives, hookEntries, apmData]);

  const clampedPrimitiveIdx = Math.min(primitiveIdx, Math.max(primitiveCount - 1, 0));
  const selectedHook = primitiveKind === "hook" ? hookEntries[clampedPrimitiveIdx] : undefined;

  const cycleModule = (delta: number) => {
    setActiveModule((cur) => {
      const idx = MODULES.findIndex((m) => m.id === cur);
      const next = (idx + delta + MODULES.length) % MODULES.length;
      return MODULES[next]?.id ?? "overview";
    });
  };

  useKeymap(
    pendingPreview
      ? []
      : [
          { key: "q", action: () => process.exit(0) },
          { key: "c", ctrl: true, action: () => process.exit(0) },
          {
            key: "escape",
            action: () => {
              setSkillMenuOpen(false);
              setSelectedSessionDetail(null);
            },
          },
          { key: "1", action: () => setActiveModule("overview") },
          { key: "2", action: () => setActiveModule("sessions") },
          { key: "3", action: () => setActiveModule("tokens") },
          { key: "4", action: () => setActiveModule("skills") },
          { key: "5", action: () => setActiveModule("primitives") },
          { key: "6", action: () => setActiveModule("cleanup") },
          { key: "7", action: () => setActiveModule("projects") },
          { key: "8", action: () => setActiveModule("sources") },
          { key: "9", action: () => setActiveModule("daemon") },
          { key: "tab", action: () => cycleModule(1) },
          { key: "right", action: () => cycleModule(1) },
          { key: "left", action: () => cycleModule(-1) },
          {
            key: "return",
            action: () => {
              if (activeModule === "skills" && skills[selectedIdx]) {
                setSkillMenuOpen((v) => !v);
              } else if (activeModule === "sessions") {
                if (selectedSessionDetail) {
                  setSelectedSessionDetail(null);
                  return;
                }
                const s = sessions[sessionIdx];
                if (!s) return;
                setStatusMessage("Loading session...");
                void client
                  .getSessionDetail(s.transcriptPath, s.harnessId)
                  .then((d) => {
                    setSelectedSessionDetail(d);
                    setStatusMessage(null);
                  })
                  .catch(() => setStatusMessage("Failed to load session detail."));
              }
            },
          },
          {
            key: "p",
            action: () => {
              if (activeModule !== "primitives") return;
              const kinds: readonly PrimitiveTabKind[] = [
                "mcp",
                "hook",
                "command",
                "lsp",
                "prompt",
                "apm",
              ];
              setPrimitiveKind((cur) => kinds[(kinds.indexOf(cur) + 1) % kinds.length] ?? "mcp");
              setPrimitiveIdx(0);
            },
          },
          {
            key: "N",
            action: () => {
              void client
                .ackNotifications({ all: true })
                .then((res) => {
                  setNotifications(res.notifications);
                  setStatusMessage(
                    res.acknowledgedIds.length > 0
                      ? `Acknowledged ${res.acknowledgedIds.length} notification(s).`
                      : "All notifications already acknowledged.",
                  );
                })
                .catch(() => setStatusMessage("Failed to acknowledge notifications."));
            },
          },
          {
            key: "r",
            action: () => {
              setStatusMessage("Rescanning harnesses & workspaces...");
              void load(true).then(() => setStatusMessage("Scan complete."));
            },
          },
          {
            key: "b",
            action: () => {
              setFilterMode((m) => (m === "broken" ? "all" : "broken"));
              setSelectedIdx(0);
            },
          },
          {
            key: "d",
            action: () => {
              setFilterMode((m) => (m === "drift" ? "all" : "drift"));
              setSelectedIdx(0);
            },
          },
          {
            key: "u",
            action: () => {
              setFilterMode((m) => (m === "updates" ? "all" : "updates"));
              setSelectedIdx(0);
            },
          },
          {
            key: "c",
            action: () => {
              setFilterMode("all");
              setSelectedIdx(0);
            },
          },
          {
            key: "s",
            action: () => {
              if (activeModule === "cleanup") {
                const c = cleanupCandidates[cleanupIdx];
                if (!c) return;
                const k = `${c.category}:${c.skillId}`;
                const scopes: RemoveTargetScope[] = ["all", "global", "project"];
                setCleanupDecisions((prev) => {
                  const cur = prev[k] ?? {
                    selected: false,
                    action: c.recommendedAction,
                    targetScope: c.recommendedScope,
                  };
                  const nextScope =
                    scopes[(scopes.indexOf(cur.targetScope) + 1) % scopes.length] ?? "all";
                  return { ...prev, [k]: { ...cur, targetScope: nextScope } };
                });
                return;
              }
              setSortMode((cur) => {
                const next =
                  SORT_CYCLE[(SORT_CYCLE.indexOf(cur) + 1) % SORT_CYCLE.length] ?? "name";
                setStatusMessage(`Sort: ${next}`);
                return next;
              });
            },
          },
          {
            key: "a",
            action: () => {
              if (activeModule !== "cleanup") return;
              const c = cleanupCandidates[cleanupIdx];
              if (!c) return;
              const k = `${c.category}:${c.skillId}`;
              const actions: CleanupActionChoice[] = [
                "remove",
                "migrate-to-apm",
                "upgrade",
                "skip",
              ];
              setCleanupDecisions((prev) => {
                const cur = prev[k] ?? {
                  selected: false,
                  action: c.recommendedAction,
                  targetScope: c.recommendedScope,
                };
                const nextAction =
                  actions[(actions.indexOf(cur.action) + 1) % actions.length] ?? "skip";
                return {
                  ...prev,
                  [k]: { ...cur, action: nextAction, selected: nextAction !== "skip" },
                };
              });
            },
          },
          {
            key: "space",
            action: () => {
              if (activeModule !== "cleanup") return;
              const c = cleanupCandidates[cleanupIdx];
              if (!c) return;
              const k = `${c.category}:${c.skillId}`;
              setCleanupDecisions((prev) => {
                const cur = prev[k] ?? {
                  selected: false,
                  action: c.recommendedAction,
                  targetScope: c.recommendedScope,
                };
                return { ...prev, [k]: { ...cur, selected: !cur.selected } };
              });
            },
          },
          {
            key: "j",
            action: () => {
              if (activeModule === "cleanup") {
                setCleanupIdx((i) => Math.min(Math.max(cleanupCandidates.length - 1, 0), i + 1));
              } else if (activeModule === "sessions") {
                setSessionIdx((i) => Math.min(Math.max(sessions.length - 1, 0), i + 1));
              } else if (activeModule === "primitives") {
                setPrimitiveIdx((i) => Math.min(Math.max(primitiveCount - 1, 0), i + 1));
              } else {
                setSelectedIdx((i) => Math.min(Math.max(skills.length - 1, 0), i + 1));
              }
            },
          },
          {
            key: "down",
            action: () => {
              if (activeModule === "cleanup") {
                setCleanupIdx((i) => Math.min(Math.max(cleanupCandidates.length - 1, 0), i + 1));
              } else if (activeModule === "sessions") {
                setSessionIdx((i) => Math.min(Math.max(sessions.length - 1, 0), i + 1));
              } else if (activeModule === "primitives") {
                setPrimitiveIdx((i) => Math.min(Math.max(primitiveCount - 1, 0), i + 1));
              } else {
                setSelectedIdx((i) => Math.min(Math.max(skills.length - 1, 0), i + 1));
              }
            },
          },
          {
            key: "k",
            action: () => {
              if (activeModule === "cleanup") {
                setCleanupIdx((i) => Math.max(0, i - 1));
              } else if (activeModule === "sessions") {
                setSessionIdx((i) => Math.max(0, i - 1));
              } else if (activeModule === "primitives") {
                setPrimitiveIdx((i) => Math.max(0, i - 1));
              } else {
                setSelectedIdx((i) => Math.max(0, i - 1));
              }
            },
          },
          {
            key: "up",
            action: () => {
              if (activeModule === "cleanup") {
                setCleanupIdx((i) => Math.max(0, i - 1));
              } else if (activeModule === "sessions") {
                setSessionIdx((i) => Math.max(0, i - 1));
              } else if (activeModule === "primitives") {
                setPrimitiveIdx((i) => Math.max(0, i - 1));
              } else {
                setSelectedIdx((i) => Math.max(0, i - 1));
              }
            },
          },
          {
            key: "x",
            action: () => {
              if (activeModule === "primitives" && primitiveKind === "hook" && selectedHook) {
                const req = {
                  targets: [toHookCleanupTarget(selectedHook)],
                  mode: "remove" as const,
                  confirmManual: true,
                };
                void client.previewHookCleanup(req).then((preview) => {
                  setPendingPreview({
                    preview,
                    execute: () => client.executeHookCleanup(req),
                  });
                });
                return;
              }
              if (activeModule === "cleanup") {
                if (cleanupQueue.length === 0) return;
                void client.previewCleanup(cleanupQueue).then((res) => {
                  setPendingPreview({
                    preview: {
                      action: "remove",
                      summary: res.summary,
                      targetSkillIds: cleanupQueue.map((q) => q.skillId),
                      commands: res.commands,
                      pathChanges: res.pathChanges,
                      warnings: res.warnings,
                    },
                    execute: async () => {
                      const execRes = await client.executeCleanup(cleanupQueue);
                      return {
                        action: "remove",
                        success: execRes.success,
                        preview: {
                          action: "remove",
                          summary: execRes.preview.summary,
                          targetSkillIds: cleanupQueue.map((q) => q.skillId),
                          commands: execRes.preview.commands,
                          pathChanges: execRes.preview.pathChanges,
                          warnings: execRes.preview.warnings,
                        },
                        executedCommands: execRes.executedCommands,
                        errors: execRes.errors,
                      };
                    },
                  });
                });
                return;
              }
              if (!selectedSkill || activeModule !== "skills") return;
              void client.previewRemove({ skillId: selectedSkill.id }).then((preview) => {
                setPendingPreview({
                  preview,
                  execute: () => client.executeRemove({ skillId: selectedSkill.id }),
                });
              });
            },
          },
          {
            key: "U",
            action: () => {
              if (!selectedSkill || activeModule !== "skills") return;
              void client
                .previewUpgrade({ scope: "skill", skillId: selectedSkill.id })
                .then((preview) => {
                  setPendingPreview({
                    preview,
                    execute: () =>
                      client.executeUpgrade({ scope: "skill", skillId: selectedSkill.id }),
                  });
                });
            },
          },
          {
            key: "m",
            action: () => {
              if (!selectedSkill || activeModule !== "skills") return;
              void client
                .previewMigrateToApm({ skillIds: [selectedSkill.id], cleanupLegacyLockfiles: true })
                .then((preview) => {
                  setPendingPreview({
                    preview,
                    execute: () =>
                      client.executeMigrateToApm({
                        skillIds: [selectedSkill.id],
                        cleanupLegacyLockfiles: true,
                      }),
                  });
                });
            },
          },
        ],
  );

  if (error) {
    return (
      <box padding={1} width="100%" height="100%" flexDirection="column" gap={1}>
        <card title="Daemon Error" borderColor="red" width="100%" height={6}>
          <text color="red">{error}</text>
          <text dim>Press [r] to retry or [q] to quit.</text>
        </card>
      </box>
    );
  }

  if (!data) {
    return (
      <box padding={1} width="100%" height="100%" flexDirection="column" gap={1}>
        <spinner preset="dots" label="Connecting to harness-controld..." color="cyan" />
        <skeleton variant="shimmer" height={4} width="100%" />
      </box>
    );
  }

  const brokenCount = data.snapshot.skills.filter((s) => s.hasBrokenLinks).length;
  const driftCount = data.snapshot.skills.filter((s) => s.hasDrift).length;
  const outdatedSkillsCount = data.snapshot.skills.filter(
    (s) => s.provenance.updateStatus.updateAvailable,
  ).length;
  const brokenHooksCount =
    hooksData?.brokenCount ??
    daemonStatus?.brokenHooksCount ??
    hookEntries.filter((h) => h.hook?.broken || h.hook?.targetExists === false).length;
  const apmOutdatedCount = apmData?.outdatedCount ?? 0;
  const totalOutdatedCount = daemonStatus?.outdatedCount ?? outdatedSkillsCount + apmOutdatedCount;
  const unreadAlerts = notifications?.unreadCount ?? daemonStatus?.unreadNotificationsCount ?? 0;
  const profilesCount = profilesData?.profiles.length ?? 0;
  const launchAgent = getLaunchAgentStatus();
  const maxHarnessDesc = Math.max(
    1,
    ...data.telemetry.byHarness.map((h) => h.tokens.descriptionTokens),
  );
  const maxAuthorFull = Math.max(1, ...data.telemetry.byAuthor.map((a) => a.tokens.fullTokens));
  const activeLabel = MODULES.find((m) => m.id === activeModule)?.label ?? "Overview";

  const daemonBadge = daemonStatus
    ? `DAEMON ONLINE :${daemonStatus.port} (pid ${daemonStatus.pid}, up ${daemonStatus.uptimeSeconds}s)`
    : "DAEMON OFFLINE";
  const alertsBadge =
    unreadAlerts > 0 || totalOutdatedCount > 0 || brokenHooksCount > 0
      ? `ALERTS: ${unreadAlerts} unread | ${totalOutdatedCount} outdated | ${brokenHooksCount} broken hooks`
      : "ALERTS: 0";

  return (
    <col padding={0} gap={0} width="100%" height="100%">
      {/* Top Status Header */}
      <box border="round" borderColor="cyan" height={3} width="100%" flexDirection="column">
        <text bold color={daemonStatus ? "cyan" : "red"}>
          {` harness-control › ${activeLabel.padEnd(12)} | ${daemonBadge} | ${alertsBadge} | Profiles: ${profilesCount}`}
        </text>
      </box>

      {/* Main Split: Sidebar + Active Module */}
      <row flexGrow={1} width="100%" gap={1}>
        {/* Left Navigable Module Sidebar */}
        <box
          border="round"
          borderColor="brightBlack"
          width={24}
          height="100%"
          flexDirection="column"
        >
          {(["MONITOR", "PRIMITIVES", "MAINTAIN"] as const).map((group) => (
            <box key={group} flexDirection="column">
              <text bold dim>
                {" "}
                {group}
              </text>
              {MODULES.filter((m) => m.group === group).map((m) => {
                const isActive = activeModule === m.id;
                return (
                  <text key={m.id} color={isActive ? "cyan" : "white"} bold={isActive}>
                    {isActive ? " ▸ " : "   "}[{m.key}] {m.label}
                  </text>
                );
              })}
            </box>
          ))}
          <divider />
          <text bold dim>
            {" "}
            PRIMITIVES
          </text>
          <text color="green">{` ● Skills (${data.snapshot.skills.length})`}</text>
          <text color={primitives && primitives.mcpServers.length > 0 ? "cyan" : "gray"}>
            {` ○ MCPs (${primitives?.mcpServers.length ?? 0})`}
          </text>
          <text color={hookEntries.length > 0 ? "cyan" : "gray"}>
            {` ○ Hooks (${hookEntries.length})`}
          </text>
          <text color={primitives && primitives.commands.length > 0 ? "cyan" : "gray"}>
            {` ○ Commands (${primitives?.commands.length ?? 0})`}
          </text>
          <text color={primitives && primitives.lsps.length > 0 ? "cyan" : "gray"}>
            {` ○ LSPs (${primitives?.lsps.length ?? 0})`}
          </text>
          <text color={primitives && primitives.prompts.length > 0 ? "cyan" : "gray"}>
            {` ○ Prompts (${primitives?.prompts.length ?? 0})`}
          </text>
          <text color={apmData && apmData.totalManifests > 0 ? "cyan" : "gray"}>
            {` ○ APM (${apmData?.totalManifests ?? 0}${apmOutdatedCount > 0 ? ` · ${apmOutdatedCount}!` : ""})`}
          </text>
          <divider />
          <text bold dim>
            {" "}
            HEALTH & PROFILES
          </text>
          <text color={brokenCount > 0 ? "red" : "green"}> Broken links: {brokenCount}</text>
          <text color={brokenHooksCount > 0 ? "red" : "green"}>
            {" "}
            Broken hooks: {brokenHooksCount}
          </text>
          <text color={driftCount > 0 ? "yellow" : "green"}> Project drift: {driftCount}</text>
          <text color={totalOutdatedCount > 0 ? "yellow" : "green"}>
            {" "}
            Outdated: {totalOutdatedCount}
          </text>
          <text color="cyan"> Profiles: {profilesCount}</text>
        </box>

        {/* Right Active Module Panel */}
        <box flexGrow={1} height="100%" flexDirection="column" gap={1}>
          {statusMessage && (
            <box height={1} width="100%">
              <text color="green"> ✓ {statusMessage}</text>
            </box>
          )}

          {activeModule === "overview" && (
            <box flexDirection="column" flexGrow={1} width="100%" gap={1}>
              <row gap={1} height={5} width="100%">
                <box
                  border="round"
                  borderColor="cyan"
                  flexGrow={1}
                  height={5}
                  flexDirection="column"
                >
                  <text bold color="cyan">
                    {" "}
                    Unique Skills
                  </text>
                  <text bold> {data.telemetry.totalUniqueSkills}</text>
                  <text dim> {data.snapshot.harnessesScanned.length} harnesses</text>
                </box>
                <box
                  border="round"
                  borderColor="blue"
                  flexGrow={1}
                  height={5}
                  flexDirection="column"
                >
                  <text bold color="blue">
                    {" "}
                    Always-On Desc
                  </text>
                  <text bold>
                    {" "}
                    {data.telemetry.totalTokens.descriptionTokens.toLocaleString()}t
                  </text>
                  <text dim> prompt overhead</text>
                </box>
                <box
                  border="round"
                  borderColor="magenta"
                  flexGrow={1}
                  height={5}
                  flexDirection="column"
                >
                  <text bold color="magenta">
                    {" "}
                    Full SKILL.md
                  </text>
                  <text bold> {data.telemetry.totalTokens.fullTokens.toLocaleString()}t</text>
                  <text dim> on-demand cost</text>
                </box>
                <box
                  border="round"
                  borderColor={brokenCount + driftCount > 0 ? "yellow" : "green"}
                  flexGrow={1}
                  height={5}
                  flexDirection="column"
                >
                  <text bold color={brokenCount + driftCount > 0 ? "yellow" : "green"}>
                    {" "}
                    Health Alerts
                  </text>
                  <text bold> {brokenCount + driftCount}</text>
                  <text dim>
                    {" "}
                    {brokenCount} broken · {driftCount} drift
                  </text>
                </box>
              </row>

              <row gap={1} flexGrow={1} width="100%">
                <box
                  border="round"
                  borderColor="cyan"
                  flexGrow={1}
                  height="100%"
                  flexDirection="column"
                >
                  <text bold color="cyan">
                    {" "}
                    Top Harnesses (Desc Tokens)
                  </text>
                  {data.telemetry.byHarness.slice(0, 6).map((h) => {
                    const ratio = Math.min(
                      1,
                      Math.max(0, h.tokens.descriptionTokens / maxHarnessDesc),
                    );
                    return (
                      <box key={h.harnessId} flexDirection="column" height={2} width="100%">
                        <text>
                          {` ${h.harnessId.padEnd(14)} ${String(h.tokens.descriptionTokens).padStart(6)}t (${h.skillCount})`}
                        </text>
                        <progressbar
                          value={ratio}
                          fillColor="cyan"
                          showLabel={false}
                          width="100%"
                          height={1}
                        />
                      </box>
                    );
                  })}
                </box>

                <box
                  border="round"
                  borderColor="blue"
                  flexGrow={1}
                  height="100%"
                  flexDirection="column"
                >
                  <text bold color="blue">
                    {" "}
                    Top Sources (Full Tokens)
                  </text>
                  {data.telemetry.byAuthor.slice(0, 6).map((a) => {
                    const ratio = Math.min(1, Math.max(0, a.tokens.fullTokens / maxAuthorFull));
                    return (
                      <box key={a.author} flexDirection="column" height={2} width="100%">
                        <text>
                          {` ${a.author.slice(0, 16).padEnd(17)} ${String(a.tokens.fullTokens).padStart(7)}t (${a.skillCount})`}
                        </text>
                        <progressbar
                          value={ratio}
                          fillColor="blue"
                          showLabel={false}
                          width="100%"
                          height={1}
                        />
                      </box>
                    );
                  })}
                </box>
              </row>

              <box
                border="round"
                borderColor="green"
                height={6}
                width="100%"
                flexDirection="column"
              >
                <text bold color="green">
                  {" "}
                  Core Daemon, Profiles, APM & Alerts
                </text>
                <text color="green">
                  {` Daemon: ${daemonStatus ? `ONLINE http://${daemonStatus.host}:${daemonStatus.port} | PID ${daemonStatus.pid} | Last scan: ${daemonStatus.lastScanAt ?? "pending"}` : "OFFLINE"}`}
                </text>
                <text color={totalOutdatedCount + brokenHooksCount > 0 ? "yellow" : "cyan"}>
                  {` Profiles: ${profilesCount} | APM: ${apmData?.totalManifests ?? 0} manifests (${apmOutdatedCount} outdated) | Hooks: ${hookEntries.length} (${brokenHooksCount} broken) | Alerts: ${unreadAlerts} unread`}
                </text>
                <text dim>
                  {" "}
                  Navigate: [1] Overview [2] Sessions [3] Tokens [4] Skills [5] Primitives [6]
                  Cleanup [7] Projects [8] Sources [9] Daemon | [N] Ack Alerts
                </text>
              </box>
            </box>
          )}

          {activeModule === "skills" && (
            <box flexDirection="column" flexGrow={1} width="100%" gap={1}>
              <box
                border="round"
                borderColor="cyan"
                flexGrow={1}
                width="100%"
                flexDirection="column"
              >
                <text bold color="cyan">
                  {` Skills Inventory (${skills.length}) — Filter: ${filterMode} | Sort: ${sortMode}`}
                </text>
                {visibleSkills.length === 0 ? (
                  <text color="yellow"> No skills match '{filterMode}'. Press [c] to clear.</text>
                ) : (
                  visibleSkills.map((s, idx) => {
                    const abs = windowStart + idx;
                    const active = abs === clampedIdx;
                    const harnesses = Array.from(
                      new Set(
                        s.exposures.map((e) =>
                          e.profile && e.profile !== "default"
                            ? `${e.harnessId}:${e.profile}`
                            : e.harnessId,
                        ),
                      ),
                    ).join(",");
                    const isOutdated = s.provenance.updateStatus.updateAvailable;
                    return (
                      <text key={s.id} color={active ? "cyan" : "white"} bold={active}>
                        {active ? " ▸ " : "   "}
                        {s.name.slice(0, 23).padEnd(24)}{" "}
                        {s.provenance.author.slice(0, 14).padEnd(15)}{" "}
                        {s.provenance.owningManager.padEnd(13)}{" "}
                        {String(s.tokens.descriptionTokens).padStart(4)}t [{harnesses.slice(0, 18)}]
                        {s.hasBrokenLinks ? " [BROKEN]" : ""}
                        {s.hasDrift ? " [DRIFT]" : ""}
                        {isOutdated ? " [OUTDATED]" : ""}
                      </text>
                    );
                  })
                )}
              </box>

              {selectedSkill && (
                <box
                  border="round"
                  borderColor="brightBlack"
                  height={7}
                  width="100%"
                  flexDirection="column"
                >
                  <text bold color="white">
                    {` Inspector [${clampedIdx + 1}/${skills.length}] ${selectedSkill.name}`}
                  </text>
                  <text dim>{` ${selectedSkill.description || "No description"}`}</text>
                  <text>
                    {` Tokens: desc=${selectedSkill.tokens.descriptionTokens} | fm=${selectedSkill.tokens.frontmatterTokens} | body=${selectedSkill.tokens.bodyTokens} | full=${selectedSkill.tokens.fullTokens} | projects=${selectedSkill.projectCount}`}
                  </text>
                  <text dim>
                    {` Profiles: ${Array.from(new Set(selectedSkill.exposures.map((e) => `${e.harnessId}:${e.profile ?? "default"}`))).join(", ")}`}
                  </text>
                  <text color="cyan"> Actions: [x] Remove [U] Upgrade [m] Migrate to APM</text>
                </box>
              )}
            </box>
          )}

          {activeModule === "tokens" && (
            <row gap={1} flexGrow={1} width="100%">
              <box
                border="round"
                borderColor="cyan"
                flexGrow={1}
                height="100%"
                flexDirection="column"
              >
                <text bold color="cyan">
                  {" "}
                  By Harness (Desc Tokens)
                </text>
                {data.telemetry.byHarness.slice(0, 12).map((h) => (
                  <text key={h.harnessId}>
                    {` ${h.harnessId.padEnd(16)} ${String(h.skillCount).padStart(3)}sk desc:${String(h.tokens.descriptionTokens).padStart(6)}t full:${String(h.tokens.fullTokens).padStart(7)}t`}
                  </text>
                ))}
              </box>
              <box
                border="round"
                borderColor="blue"
                flexGrow={1}
                height="100%"
                flexDirection="column"
              >
                <text bold color="blue">
                  {" "}
                  By Source
                </text>
                {data.telemetry.byAuthor.slice(0, 12).map((a) => (
                  <text key={a.author}>
                    {` ${a.author.slice(0, 18).padEnd(19)} ${String(a.skillCount).padStart(3)}sk desc:${String(a.tokens.descriptionTokens).padStart(6)}t full:${String(a.tokens.fullTokens).padStart(7)}t`}
                  </text>
                ))}
              </box>
            </row>
          )}

          {activeModule === "projects" && (
            <box
              border="round"
              borderColor="yellow"
              flexGrow={1}
              width="100%"
              flexDirection="column"
            >
              <text bold color="yellow">
                {" "}
                Cross-Project Aggregation & Drift
              </text>
              {skills
                .filter((s) => s.projectCount > 0)
                .slice(0, 16)
                .map((s) => (
                  <text key={s.id} color={s.hasDrift ? "yellow" : "green"}>
                    {` ${s.name.slice(0, 24).padEnd(25)} (${s.projectCount} proj)${s.hasDrift ? " [DRIFT]" : " [SYNC] "} ${s.projectPaths[0] ?? ""}`}
                  </text>
                ))}
            </box>
          )}

          {activeModule === "sources" && (
            <row gap={1} flexGrow={1} width="100%">
              <box
                border="round"
                borderColor="magenta"
                flexGrow={1}
                height="100%"
                flexDirection="column"
              >
                <text bold color="magenta">
                  {" "}
                  Source Catalogs (Installed / Available / Deprecated)
                </text>
                {data.sources.slice(0, 14).map((src) => (
                  <text key={src.sourceId} color="white">
                    {` ${(src.marketplaceName ?? src.sourceRepo ?? src.author).slice(0, 28).padEnd(29)} [${src.owningManager.padEnd(11)}] i:${String(src.installedCount).padStart(2)} a:${String(src.availableCount).padStart(2)} d:${String(src.deprecatedCount).padStart(2)}`}
                  </text>
                ))}
              </box>
              <box
                border="round"
                borderColor="cyan"
                flexGrow={1}
                height="100%"
                flexDirection="column"
              >
                <text bold color="cyan">
                  {` APM Manifests (${apmData?.totalManifests ?? 0} · ${apmOutdatedCount} outdated)`}
                </text>
                {!apmData || apmData.manifests.length === 0 ? (
                  <text dim> No apm.yml / apm.yaml manifests found.</text>
                ) : (
                  apmData.manifests.slice(0, 14).map((m) => (
                    <text key={m.id} color={m.outdatedCount > 0 ? "yellow" : "green"}>
                      {` [${m.scope.padEnd(7)}] ${m.name.slice(0, 22).padEnd(23)} deps:${String(m.totalDependencies).padStart(2)} out:${String(m.outdatedCount).padStart(2)} ${m.hasLockfile ? "lock" : "nolock"}`}
                    </text>
                  ))
                )}
              </box>
            </row>
          )}

          {activeModule === "daemon" && (
            <box
              border="round"
              borderColor={daemonStatus ? "green" : "red"}
              flexGrow={1}
              width="100%"
              flexDirection="column"
            >
              <text bold color={daemonStatus ? "green" : "red"}>
                {` Core Daemon Status — ${daemonStatus ? "ONLINE" : "OFFLINE"}`}
              </text>
              {daemonStatus && (
                <box flexDirection="column">
                  <text>{` Endpoint:    http://${daemonStatus.host}:${daemonStatus.port}`}</text>
                  <text>{` PID:         ${daemonStatus.pid}`}</text>
                  <text>{` Version:     ${daemonStatus.version}`}</text>
                  <text>{` Uptime:      ${daemonStatus.uptimeSeconds}s`}</text>
                  <text>{` Started At:  ${daemonStatus.startedAt}`}</text>
                  <text>{` Last Scan:   ${daemonStatus.lastScanAt ?? "n/a"}`}</text>
                  <text>
                    {` Cached:      ${daemonStatus.cachedSkillsCount} skills across ${daemonStatus.harnessesCount} harnesses`}
                  </text>
                  <text>
                    {` Scheduler:   ${daemonStatus.schedulerRunning ? `active (${Math.round(daemonStatus.scanIntervalMs / 60000)}m)` : "inactive"} | Outdated: ${daemonStatus.outdatedCount} | Broken hooks: ${daemonStatus.brokenHooksCount} | Unread: ${daemonStatus.unreadNotificationsCount}`}
                  </text>
                </box>
              )}
              <divider />
              <text bold color="cyan">
                {" "}
                macOS LaunchAgent & Profiles
              </text>
              <text>
                {launchAgent.supported
                  ? ` LaunchAgent: ${launchAgent.installed ? (launchAgent.loaded ? `installed & loaded (pid ${launchAgent.pid ?? "-"})` : "installed (not loaded)") : "not installed"} — ${launchAgent.plistPath}`
                  : " LaunchAgent: unsupported on this OS"}
              </text>
              <text dim>{` Logs:        ${launchAgent.logPath}`}</text>
              <text>{` Profiles:    ${profilesData?.profiles.map((p) => `${p.harnessId}:${p.name}`).join(", ") || "none"}`}</text>
              <divider />
              <text dim> Press [r] to trigger a fresh scan or [N] to acknowledge alerts.</text>
            </box>
          )}

          {activeModule === "cleanup" && (
            <box
              border="rounded"
              borderColor="cyan"
              flexGrow={1}
              width="100%"
              flexDirection="column"
              padding={1}
            >
              <text bold color="cyan">
                {` Cleanup Planner — ${cleanupCandidates.length} candidates`}
              </text>
              {cleanupPreview && (
                <text color="green">
                  {` Queue: ${cleanupPreview.impact.removeCount} rm · ${cleanupPreview.impact.migrateCount} apm · -${cleanupPreview.impact.tokensSavedDesc} desc (-${cleanupPreview.impact.tokensSavedDescPct}%) · -${cleanupPreview.impact.tokensSavedFull} full (-${cleanupPreview.impact.tokensSavedFullPct}%)`}
                </text>
              )}
              <divider />
              {cleanupCandidates.length === 0 ? (
                <text dim> No cleanup issues detected.</text>
              ) : (
                cleanupCandidates
                  .slice(
                    Math.max(
                      0,
                      Math.min(cleanupIdx - 4, Math.max(0, cleanupCandidates.length - pageSize)),
                    ),
                    Math.max(
                      0,
                      Math.min(cleanupIdx - 4, Math.max(0, cleanupCandidates.length - pageSize)),
                    ) + pageSize,
                  )
                  .map((c, idx) => {
                    const start = Math.max(
                      0,
                      Math.min(cleanupIdx - 4, Math.max(0, cleanupCandidates.length - pageSize)),
                    );
                    const isActive = start + idx === cleanupIdx;
                    const dec = cleanupDecisions[`${c.category}:${c.skillId}`];
                    const mark = dec?.selected ? "[x]" : "[ ]";
                    const act = dec?.action ?? c.recommendedAction;
                    const scope =
                      act === "remove" ? `(${dec?.targetScope ?? c.recommendedScope})` : "";
                    return (
                      <text
                        key={`${c.category}:${c.skillId}`}
                        bold={isActive}
                        color={isActive ? "cyan" : dec?.selected ? "yellow" : "white"}
                      >
                        {`${isActive ? ">" : " "} ${mark} [${c.category.padEnd(10)}] ${c.skillName.slice(0, 22).padEnd(22)} ${act.padEnd(14)} ${scope.padEnd(9)} -${c.descriptionTokens}t`}
                      </text>
                    );
                  })
              )}
            </box>
          )}

          {activeModule === "sessions" && (
            <box
              border="round"
              borderColor="brightBlack"
              flexDirection="column"
              flexGrow={1}
              width="100%"
              padding={1}
            >
              {selectedSessionDetail ? (
                <box flexDirection="column" gap={1}>
                  <text bold color="cyan">
                    {` ${selectedSessionDetail.title} (${selectedSessionDetail.harnessId})`}
                  </text>
                  <text dim>
                    {` ${selectedSessionDetail.promptCount} prompts · ${selectedSessionDetail.totalTokens.toLocaleString()} tokens · $${selectedSessionDetail.estimatedCostUsd.toFixed(4)} · [Esc] Back`}
                  </text>
                  <text dim>{` Path: ${selectedSessionDetail.transcriptPath}`}</text>
                  <divider />
                  {selectedSessionDetail.messages.slice(-8).map((m, idx) => (
                    <box key={idx} flexDirection="column">
                      <text bold color={m.role === "user" ? "cyan" : "green"}>
                        {` ${m.role === "user" ? "You" : "Assistant"}:`}
                      </text>
                      <text>{`   ${m.content.replace(/\s+/g, " ").slice(0, 120)}`}</text>
                    </box>
                  ))}
                </box>
              ) : (
                <box flexDirection="column">
                  <text bold color="cyan">
                    {` Sessions — ${sessions.length} transcripts`}
                  </text>
                  <divider />
                  {sessions.length === 0 ? (
                    <text dim> No sessions discovered.</text>
                  ) : (
                    sessions.slice(0, pageSize).map((s, idx) => {
                      const isActive = idx === sessionIdx;
                      return (
                        <text key={s.id} bold={isActive} color={isActive ? "cyan" : "white"}>
                          {`${isActive ? ">" : " "} [${s.harnessId.slice(0, 10).padEnd(10)}] ${s.title.slice(0, 42).padEnd(42)} ${(s.model ?? "-").slice(0, 20).padEnd(20)} ${s.id.slice(0, 8)}`}
                        </text>
                      );
                    })
                  )}
                </box>
              )}
            </box>
          )}

          {activeModule === "primitives" && (
            <box flexDirection="column" flexGrow={1} width="100%" gap={1}>
              <box
                border="round"
                borderColor="brightBlack"
                flexDirection="column"
                flexGrow={1}
                width="100%"
                padding={1}
              >
                <text bold color="cyan">
                  {` Primitives — ${primitiveKind.toUpperCase()} (${primitives?.summary.totalPrimitives ?? 0} total · ${primitives?.summary.driftedCount ?? 0} drifted · Broken hooks: ${brokenHooksCount} · APM: ${apmData?.totalManifests ?? 0}/${apmOutdatedCount} out · Profiles: ${profilesCount}) ([p] switch)`}
                </text>
                <divider />
                {!primitives && primitiveKind !== "apm" ? (
                  <text dim> Loading primitives...</text>
                ) : primitiveKind === "apm" ? (
                  (() => {
                    const manifests = apmData?.manifests ?? [];
                    if (manifests.length === 0) {
                      return <text dim> No apm.yml / apm.yaml manifests discovered.</text>;
                    }
                    const pWin = Math.max(
                      0,
                      Math.min(
                        clampedPrimitiveIdx - Math.floor(pageSize / 2),
                        Math.max(0, manifests.length - pageSize),
                      ),
                    );
                    return manifests.slice(pWin, pWin + pageSize).map((m, idx) => {
                      const isActive = pWin + idx === clampedPrimitiveIdx;
                      return (
                        <text
                          key={m.id}
                          bold={isActive}
                          color={isActive ? "cyan" : m.outdatedCount > 0 ? "yellow" : "green"}
                        >
                          {`${isActive ? ">" : " "} [${m.scope.padEnd(7)}] ${m.name.slice(0, 24).padEnd(24)} deps:${String(m.totalDependencies).padStart(2)} out:${String(m.outdatedCount).padStart(2)} ${m.hasLockfile ? "[locked]  " : "[no-lock] "} ${m.manifestPath.slice(-40)}`}
                        </text>
                      );
                    });
                  })()
                ) : primitiveKind === "hook" ? (
                  (() => {
                    if (hookEntries.length === 0) {
                      return <text dim> No hook entries found.</text>;
                    }
                    const hookPage = Math.max(4, pageSize - 7);
                    const hWin = Math.max(
                      0,
                      Math.min(
                        clampedPrimitiveIdx - Math.floor(hookPage / 2),
                        Math.max(0, hookEntries.length - hookPage),
                      ),
                    );
                    return hookEntries.slice(hWin, hWin + hookPage).map((entry, idx) => {
                      const isActive = hWin + idx === clampedPrimitiveIdx;
                      const h = entry.hook;
                      const toolGroup = (h?.toolGroup ?? "manual").slice(0, 12).padEnd(12);
                      const prof = (entry.profile ?? h?.profile ?? "default").slice(0, 12);
                      const harnessProf = `${entry.harnessId}:${prof}`.slice(0, 19).padEnd(19);
                      const eventName = (h?.event ?? entry.name).slice(0, 18).padEnd(18);
                      const isBroken = Boolean(h?.broken || h?.targetExists === false);
                      return (
                        <text
                          key={entry.id}
                          bold={isActive}
                          color={
                            isActive
                              ? "cyan"
                              : isBroken
                                ? "red"
                                : entry.hasDrift
                                  ? "yellow"
                                  : "white"
                          }
                        >
                          {`${isActive ? ">" : " "} [${toolGroup}] ${eventName} ${harnessProf} mgr:${entry.owningManager.slice(0, 10).padEnd(10)} ${isBroken ? "[BROKEN TARGET]" : "[ok]           "}`}
                        </text>
                      );
                    });
                  })()
                ) : (
                  (() => {
                    const list =
                      primitiveKind === "mcp"
                        ? primitives!.mcpServers.map((m) => ({
                            id: `${m.name}:${m.transport}`,
                            name: m.name,
                            detail: m.commandOrUrl,
                            harness: m.harnesses.join(","),
                            manager: m.owningManager,
                            scope: m.scope,
                            hasDrift: m.hasDrift,
                            tokens: m.estimatedTokens,
                          }))
                        : (primitiveKind === "command"
                            ? primitives!.commands
                            : primitiveKind === "lsp"
                              ? primitives!.lsps
                              : primitives!.prompts
                          ).map((entry) => ({
                            id: entry.id,
                            name: entry.name,
                            detail: entry.detail ?? entry.path,
                            harness: entry.harnessId,
                            manager: entry.owningManager,
                            scope: entry.scope,
                            hasDrift: entry.hasDrift,
                            tokens: entry.estimatedTokens,
                          }));
                    if (list.length === 0) {
                      return <text dim> No {primitiveKind} entries found.</text>;
                    }
                    const pWin = Math.max(
                      0,
                      Math.min(
                        clampedPrimitiveIdx - Math.floor(pageSize / 2),
                        Math.max(0, list.length - pageSize),
                      ),
                    );
                    return list.slice(pWin, pWin + pageSize).map((item, idx) => {
                      const isActive = pWin + idx === clampedPrimitiveIdx;
                      const driftFlag = item.hasDrift ? "!DRIFT" : "ok    ";
                      return (
                        <text
                          key={item.id}
                          bold={isActive}
                          color={isActive ? "cyan" : item.hasDrift ? "yellow" : "white"}
                        >
                          {`${isActive ? ">" : " "} [${item.manager.slice(0, 8).padEnd(8)}] ${item.name.slice(0, 22).padEnd(22)} ${item.scope.padEnd(7)} ${driftFlag} ${String(item.tokens).padStart(5)}t ${item.harness.slice(0, 14)}`}
                        </text>
                      );
                    });
                  })()
                )}
              </box>

              {primitiveKind === "hook" && selectedHook && (
                <box
                  border="round"
                  borderColor={
                    selectedHook.hook?.broken || selectedHook.hook?.targetExists === false
                      ? "red"
                      : "brightBlack"
                  }
                  height={7}
                  width="100%"
                  flexDirection="column"
                >
                  <text bold color="white">
                    {` Hook Inspector [${clampedPrimitiveIdx + 1}/${hookEntries.length}] ${selectedHook.hook?.event ?? selectedHook.name} (${selectedHook.hook?.toolGroup ?? "manual"})`}
                  </text>
                  <text dim>
                    {` Profile: ${selectedHook.harnessId}:${selectedHook.profile ?? selectedHook.hook?.profile ?? "default"} | Matcher: ${selectedHook.hook?.matcher ?? "*"} | Manager: ${selectedHook.owningManager}`}
                  </text>
                  <text>
                    {` Command: ${(selectedHook.hook?.command ?? selectedHook.detail ?? "-").slice(0, 100)}`}
                  </text>
                  <text
                    color={
                      selectedHook.hook?.broken || selectedHook.hook?.targetExists === false
                        ? "red"
                        : "green"
                    }
                  >
                    {` Target: ${selectedHook.hook?.targetPath ?? "-"} (${selectedHook.hook?.targetExists === false ? "BROKEN - MISSING ON DISK" : "ok"}) | Config: ${selectedHook.hook?.configPath ?? selectedHook.path}`}
                  </text>
                  <text color="cyan"> Actions: [x] Remove / Cleanup Hook (dry-run preview)</text>
                </box>
              )}
            </box>
          )}

          {skillMenuOpen && activeModule === "skills" && skills[selectedIdx] && (
            <box border="round" borderColor="cyan" flexDirection="column" padding={1} width="100%">
              <text bold color="cyan">
                {` Actions for ${skills[selectedIdx]?.name} ([Esc] close)`}
              </text>
              <text> [U] Upgrade via package manager [m] Migrate to APM [x] Remove (dry-run)</text>
            </box>
          )}

          {pendingPreview && (
            <PreviewModal
              preview={pendingPreview.preview}
              onCancel={() => setPendingPreview(null)}
              onConfirm={() => {
                const run = pendingPreview.execute;
                setPendingPreview(null);
                setStatusMessage("Executing...");
                void run().then((res) => {
                  setStatusMessage(
                    res.success ? "Action succeeded." : `Failed: ${res.errors.join("; ")}`,
                  );
                  void load(true);
                });
              }}
            />
          )}
        </box>
      </row>

      {/* Bottom Shortcut Bar */}
      <box height={1} width="100%">
        <text dim>
          {" "}
          [1-9/Tab] Switch Module [r] Rescan [N] Ack Alerts [q] Quit
          {activeModule === "skills"
            ? "  |  [j/k] Navigate  [Enter] Actions  [b/d/u/c] Filter  [s] Sort"
            : activeModule === "sessions"
              ? "  |  [j/k] Navigate  [Enter] Inspect  [Esc] Back"
              : activeModule === "primitives"
                ? `  |  [j/k] Navigate  [p] Switch Kind${primitiveKind === "hook" ? "  [x] Cleanup Hook" : ""}`
                : activeModule === "cleanup"
                  ? "  |  [j/k] Navigate  [space] Toggle  [a] Action  [s] Scope  [x] Execute"
                  : ""}
        </text>
      </box>
    </col>
  );
}

export async function launchTui(client: DaemonClient): Promise<void> {
  const [initialData, initialStatus] = await Promise.all([
    client.getInventory(false).catch(() => undefined),
    client.getStatus().catch(() => null),
  ]);
  await render(
    <HarnessManagerTui
      client={client}
      {...(initialData ? { initialData } : {})}
      initialStatus={initialStatus}
    />,
    { title: "harness-control" },
  );
}
