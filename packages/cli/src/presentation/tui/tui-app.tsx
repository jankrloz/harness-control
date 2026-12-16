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
import { getLaunchAgentStatus } from "../../shared/launch-agent.adapter.js";
import { toHookCleanupTarget } from "../../shared/output.helper.js";
import { PreviewModal } from "./components/preview-modal.js";
import {
  type CleanupDecision,
  type FilterMode,
  MODULES,
  type ModuleId,
  type PrimitiveTabKind,
  SORT_CYCLE,
  type SortMode,
} from "./tui.types.js";
import { CleanupView } from "./views/cleanup.view.js";
import { DaemonView } from "./views/daemon.view.js";
import { OverviewView } from "./views/overview.view.js";
import { PrimitivesView } from "./views/primitives.view.js";
import { ProjectsView } from "./views/projects.view.js";
import { SessionsView } from "./views/sessions.view.js";
import { SkillsView } from "./views/skills.view.js";
import { SourcesView } from "./views/sources.view.js";
import { TokensView } from "./views/tokens.view.js";

interface TuiProps {
  readonly client: DaemonClient;
  readonly initialData?: InventoryResponse;
  readonly initialStatus?: DaemonStatus | null;
}

function HarnessManagerTui({ client, initialData, initialStatus }: TuiProps) {
  const [data, setData] = useState<InventoryResponse | null>(initialData ?? null);
  const [daemonStatus, setDaemonStatus] = useState<DaemonStatus | null>(initialStatus ?? null);
  const [cleanupCandidates, setCleanupCandidates] = useState<readonly CleanupCandidate[]>([]);
  const [cleanupIdx, setCleanupIdx] = useState(0);
  const [cleanupDecisions, setCleanupDecisions] = useState<Record<string, CleanupDecision>>({});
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
          const next: Record<string, CleanupDecision> = {};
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

  const moveSelection = (delta: 1 | -1) => {
    const step = (cur: number, count: number) =>
      delta > 0 ? Math.min(Math.max(count - 1, 0), cur + 1) : Math.max(0, cur - 1);

    if (activeModule === "cleanup") {
      setCleanupIdx((i) => step(i, cleanupCandidates.length));
    } else if (activeModule === "sessions") {
      setSessionIdx((i) => step(i, sessions.length));
    } else if (activeModule === "primitives") {
      setPrimitiveIdx((i) => step(i, primitiveCount));
    } else {
      setSelectedIdx((i) => step(i, skills.length));
    }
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
          { key: "j", action: () => moveSelection(1) },
          { key: "down", action: () => moveSelection(1) },
          { key: "k", action: () => moveSelection(-1) },
          { key: "up", action: () => moveSelection(-1) },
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
            <OverviewView
              data={data}
              daemonStatus={daemonStatus}
              brokenCount={brokenCount}
              driftCount={driftCount}
              brokenHooksCount={brokenHooksCount}
              apmOutdatedCount={apmOutdatedCount}
              totalOutdatedCount={totalOutdatedCount}
              unreadAlerts={unreadAlerts}
              profilesCount={profilesCount}
              apmManifestsCount={apmData?.totalManifests ?? 0}
              hookEntriesCount={hookEntries.length}
              maxHarnessDesc={maxHarnessDesc}
              maxAuthorFull={maxAuthorFull}
            />
          )}

          {activeModule === "skills" && (
            <SkillsView
              skills={skills}
              visibleSkills={visibleSkills}
              windowStart={windowStart}
              clampedIdx={clampedIdx}
              selectedSkill={selectedSkill}
              filterMode={filterMode}
              sortMode={sortMode}
            />
          )}

          {activeModule === "tokens" && <TokensView telemetry={data.telemetry} />}

          {activeModule === "projects" && <ProjectsView skills={skills} />}

          {activeModule === "sources" && (
            <SourcesView
              sources={data.sources}
              apmData={apmData}
              apmOutdatedCount={apmOutdatedCount}
            />
          )}

          {activeModule === "daemon" && (
            <DaemonView
              daemonStatus={daemonStatus}
              launchAgent={launchAgent}
              profilesData={profilesData}
            />
          )}

          {activeModule === "cleanup" && (
            <CleanupView
              cleanupCandidates={cleanupCandidates}
              cleanupIdx={cleanupIdx}
              cleanupDecisions={cleanupDecisions}
              cleanupPreview={cleanupPreview}
              pageSize={pageSize}
            />
          )}

          {activeModule === "sessions" && (
            <SessionsView
              sessions={sessions}
              sessionIdx={sessionIdx}
              pageSize={pageSize}
              selectedSessionDetail={selectedSessionDetail}
            />
          )}

          {activeModule === "primitives" && (
            <PrimitivesView
              primitives={primitives}
              primitiveKind={primitiveKind}
              clampedPrimitiveIdx={clampedPrimitiveIdx}
              pageSize={pageSize}
              hookEntries={hookEntries}
              selectedHook={selectedHook}
              brokenHooksCount={brokenHooksCount}
              apmData={apmData}
              apmOutdatedCount={apmOutdatedCount}
              profilesCount={profilesCount}
            />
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
