import type {
  ActionResult,
  CleanupCandidate,
  CleanupPreviewResponse,
  CleanupQueueItem,
  DryRunPreview,
  HarnessId,
  PrimitivesSnapshot,
  SessionDetail,
  SessionSummary,
  SkillRecord,
  UsageDashboardSnapshot,
} from "@harness-control/core";
import type {
  DiscoverResponse,
  DiscoverSkillEntry,
  InventoryResponse,
} from "@harness-control/server";
import { ApmView } from "@modules/apm/ApmView";
import { CleanupPage } from "@modules/cleanup/CleanupPage";
import { DiscoverPage } from "@modules/discover/DiscoverPage";
import {
  NotificationsCenterButton,
  NotificationsCenterDrawer,
} from "@modules/notifications/NotificationsCenter";
import { OverviewPage } from "@modules/overview/OverviewPage";
import { PrimitivesPage } from "@modules/primitives/PrimitivesPage";
import { ProfilesManagerModal } from "@modules/profiles/ProfilesManagerModal";
import { ProjectsPage } from "@modules/projects/ProjectsPage";
import { SessionsPage } from "@modules/sessions/SessionsPage";
import { SettingsModal } from "@modules/settings/SettingsModal";
import { SkillsPage } from "@modules/skills/SkillsPage";
import { SourcesPage } from "@modules/sources/SourcesPage";
import { UsagePage } from "@modules/usage/UsagePage";
import { daemonClient } from "@shared/api/daemon-client";
import { HarnessIcon } from "@shared/components/HarnessIcon";
import { FilterSelect } from "@shared/components/ui/filter-select";
import type {
  ApmDependency,
  ApmSnapshot,
  CleanupDecision,
  ExtendedDaemonStatus,
  HealthFilter,
  HooksResponse,
  NotificationItem,
  NotificationKind,
  OutdatedNotification,
  PreviewModalState,
  PrimitiveActionRequest,
  PrimitiveTabId,
  ProfilesResponse,
  RemoveModalContext,
  SelectedPrimitive,
  SortColumn,
  SortDirection,
  ThemeMode,
  ViewId,
} from "@shared/contracts/contracts";
import { cleanupKey } from "@shared/lib/format";
import {
  buildLocationHash,
  isPrimitiveTabId,
  navigateWithTransition,
  PRIMITIVE_NAV,
  VALID_VIEWS,
  VIEW_ICONS,
  VIEW_SUBTITLES,
  VIEW_TITLES,
} from "@shared/lib/navigation";
import { collator } from "@shared/lib/utils";
import {
  AlertTriangle,
  ArrowUpCircle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Cpu,
  FileText,
  Flame,
  FolderGit2,
  GitCompare,
  Globe,
  History,
  Layers,
  LayoutGrid,
  List as ListIcon,
  Moon,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  UserCog,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

const PAGE_SIZE = 50;

export function App() {
  const [data, setData] = useState<InventoryResponse | null>(null);
  const [daemonStatus, setDaemonStatus] = useState<ExtendedDaemonStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewId>("home");
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = window.localStorage.getItem("hc-theme");
      return saved === "light" || saved === "dark" ? saved : "dark";
    } catch {
      return "dark";
    }
  });
  const [search, setSearch] = useState("");
  const [harnessSearch, setHarnessSearch] = useState("");
  const [collapsedSidebarSections, setCollapsedSidebarSections] = useState<
    Set<"monitor" | "primitives" | "maintain" | "harnesses">
  >(() => new Set());
  const [showEmptyHarnesses, setShowEmptyHarnesses] = useState(false);
  const [harnessFilter, setHarnessFilter] = useState<HarnessId | "all">("all");
  const [profileFilter, setProfileFilter] = useState<string>("all");
  const [profilesData, setProfilesData] = useState<ProfilesResponse | null>(null);
  const [profilesModalOpen, setProfilesModalOpen] = useState(false);
  const [scopeFilter, setScopeFilter] = useState<"all" | "global" | "project">("all");
  const [authorFilter, setAuthorFilter] = useState<string>("all");
  const [managerFilter, setManagerFilter] = useState<string>("all");
  const [healthFilter, setHealthFilter] = useState<HealthFilter>("all");
  const [sortCol, setSortCol] = useState<SortColumn>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("ascending");
  const [layoutMode, setLayoutMode] = useState<"list" | "cards">("list");
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [previewModal, setPreviewModal] = useState<PreviewModalState | null>(null);
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discoverMode, setDiscoverMode] = useState<"trending" | "search">("trending");
  const [discoverData, setDiscoverData] = useState<DiscoverResponse | null>(null);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [installTarget, setInstallTarget] = useState<DiscoverSkillEntry | null>(null);
  const [installManager, setInstallManager] = useState<"npx-skills" | "apm">("npx-skills");
  const [installScope, setInstallScope] = useState<"global" | "project">("global");
  const [installProjectPath, setInstallProjectPath] = useState("");
  const [cleanupCandidates, setCleanupCandidates] = useState<readonly CleanupCandidate[]>([]);
  const [cleanupDecisions, setCleanupDecisions] = useState<Record<string, CleanupDecision>>({});
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreviewResponse | null>(null);
  const [cleanupExecuting, setCleanupExecuting] = useState(false);
  const [primitivesData, setPrimitivesData] = useState<PrimitivesSnapshot | null>(null);
  const [hooksData, setHooksData] = useState<HooksResponse | null>(null);
  const [apmData, setApmData] = useState<ApmSnapshot | null>(null);
  const [apmLoading, setApmLoading] = useState(false);
  const [notificationsData, setNotificationsData] = useState<OutdatedNotification | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsInitialKind, setNotificationsInitialKind] = useState<
    NotificationKind | "all"
  >("all");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rescanningNotifications, setRescanningNotifications] = useState(false);
  const [primitiveTab, setPrimitiveTab] = useState<PrimitiveTabId>("mcp");
  const [selectedPrimitive, setSelectedPrimitive] = useState<SelectedPrimitive | null>(null);
  const [sessionsData, setSessionsData] = useState<readonly SessionSummary[]>([]);
  const [selectedSessionDetail, setSelectedSessionDetail] = useState<SessionDetail | null>(null);
  const [sessionDetailLoading, setSessionDetailLoading] = useState(false);
  const [usageMetricsData, setUsageMetricsData] = useState<UsageDashboardSnapshot | null>(null);
  const [tokensTab, setTokensTab] = useState<"budgets" | "requests">("requests");
  const [installPreview, setInstallPreview] = useState<DryRunPreview | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  const dialogRef = useRef<HTMLDialogElement>(null);
  const installDialogRef = useRef<HTMLDialogElement>(null);
  const installProjectId = useId();

  const lastNotifFingerprintRef = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
    try {
      window.localStorage.setItem("hc-theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    document.title = `${VIEW_TITLES[view]} | harness-control`;
  }, [view]);

  const refreshApm = useCallback(async (refresh = false) => {
    setApmLoading(true);
    try {
      const res = await daemonClient.getApm(refresh);
      setApmData(res);
    } catch {
      // Ignore if endpoint unavailable
    } finally {
      setApmLoading(false);
    }
  }, []);

  const load = useCallback(async (refresh = false) => {
    try {
      setLoading(true);
      setError(null);
      if (refresh) {
        await daemonClient.rescanDaemon().catch(() => undefined);
      }
      const [res, status, profilesRes, notifRes] = await Promise.all([
        daemonClient.getInventory(refresh),
        daemonClient.getStatus().catch(() => null),
        daemonClient.getProfiles().catch(() => null),
        daemonClient.getNotifications(refresh).catch(() => null),
      ]);
      setData(res);
      setDaemonStatus(status);
      if (profilesRes) setProfilesData(profilesRes);
      if (notifRes) setNotificationsData(notifRes);
      if (refresh) {
        setHooksData(null);
        setPrimitivesData(null);
        setLiveAnnouncement(`Rescan complete: ${res.snapshot.skills.length} skills discovered.`);
      }
    } catch (err) {
      setDaemonStatus(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);

    const pollOnce = () => {
      if (document.hidden) return;
      void daemonClient
        .getStatus()
        .then((status) => {
          setDaemonStatus(status);
          const fp = `${status.lastScanAt ?? ""}:${status.notificationsCount ?? 0}:${status.unreadNotificationsCount ?? 0}`;
          if (lastNotifFingerprintRef.current !== fp) {
            lastNotifFingerprintRef.current = fp;
            void daemonClient
              .getNotifications(false)
              .then(setNotificationsData)
              .catch(() => undefined);
          }
        })
        .catch(() => setDaemonStatus(null));
    };

    const timer = setInterval(pollOnce, 15_000);
    const onVisibilityChange = () => {
      if (!document.hidden) pollOnce();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [load]);

  useEffect(() => {
    if (view === "primitives" && !primitivesData) {
      void daemonClient
        .getPrimitives()
        .then(setPrimitivesData)
        .catch(() => undefined);
    }
    if (view === "primitives" && !hooksData) {
      void daemonClient
        .getHooks()
        .then(setHooksData)
        .catch(() => undefined);
    }
    if (view === "apm" && !apmData && !apmLoading) {
      void refreshApm(false);
    }
    if (view === "sessions" && sessionsData.length === 0) {
      void daemonClient
        .getSessions()
        .then((res) => setSessionsData(res.sessions))
        .catch(() => undefined);
    }
    if (view === "tokens" && !usageMetricsData) {
      void daemonClient
        .getUsageMetrics()
        .then(setUsageMetricsData)
        .catch(() => undefined);
    }
  }, [
    apmData,
    apmLoading,
    hooksData,
    primitivesData,
    refreshApm,
    sessionsData.length,
    usageMetricsData,
    view,
  ]);

  const loadCleanupPlan = useCallback(async () => {
    try {
      const plan = await daemonClient.getCleanupPlan(false);
      setCleanupCandidates(plan.candidates);
      setCleanupDecisions((prev) => {
        const next: Record<string, CleanupDecision> = {};
        for (const c of plan.candidates) {
          const key = cleanupKey(c);
          next[key] = prev[key] ?? {
            selected: c.category === "duplicates" && c.recommendedAction !== "skip",
            action: c.recommendedAction,
            targetScope: c.recommendedScope,
          };
        }
        return next;
      });
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    if (data) void loadCleanupPlan();
  }, [data, loadCleanupPlan]);

  const cleanupQueue: readonly CleanupQueueItem[] = useMemo(() => {
    const items: CleanupQueueItem[] = [];
    for (const c of cleanupCandidates) {
      const dec = cleanupDecisions[cleanupKey(c)];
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
    if (view !== "cleanup") return;
    let active = true;
    void daemonClient
      .previewCleanup(cleanupQueue)
      .then((res) => {
        if (active) setCleanupPreview(res);
      })
      .catch(() => {
        if (active) setCleanupPreview(null);
      });
    return () => {
      active = false;
    };
  }, [view, cleanupQueue]);

  const loadDiscover = useCallback(async (q: string, mode: "trending" | "search") => {
    setDiscoverLoading(true);
    try {
      const res = await daemonClient.getDiscover(q, mode);
      setDiscoverData(res);
    } catch {
      setDiscoverData(null);
    } finally {
      setDiscoverLoading(false);
    }
  }, []);

  useEffect(() => {
    if (view === "discover" && !discoverData && !discoverLoading) {
      void loadDiscover(discoverQuery, discoverMode);
    }
  }, [discoverData, discoverLoading, discoverMode, discoverQuery, loadDiscover, view]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (previewModal && !dialog.open) {
      dialog.showModal();
    } else if (!previewModal && dialog.open) {
      dialog.close();
    }
  }, [previewModal]);

  useEffect(() => {
    const dialog = installDialogRef.current;
    if (!dialog) return;
    if (installTarget && !dialog.open) {
      dialog.showModal();
    } else if (!installTarget && dialog.open) {
      dialog.close();
    }
  }, [installTarget]);

  useEffect(() => {
    const applyHash = () => {
      const raw = window.location.hash.replace(/^#\/?/, "");
      if (!raw) return;
      const parts = raw.split("/").map(decodeURIComponent);
      const root = parts[0];
      if (root === "outdated" || root === "notifications") {
        const sub = parts[1];
        if (
          sub === "outdated-skill" ||
          sub === "outdated-apm" ||
          sub === "broken-hook" ||
          sub === "broken-symlink"
        ) {
          setNotificationsInitialKind(sub);
        } else {
          setNotificationsInitialKind("all");
        }
        setNotificationsOpen(true);
        return;
      }
      if (root === "settings") {
        setSettingsOpen(true);
        return;
      }
      if (root === "profiles") {
        setProfilesModalOpen(true);
        return;
      }
      if (root === "skills") {
        setView("inventory");
        setSelectedSkillId(parts[1] ?? null);
        return;
      }
      if (root === "primitives") {
        setView("primitives");
        const tab = parts[1];
        if (isPrimitiveTabId(tab)) {
          setPrimitiveTab(tab);
        }
        if (!parts[2]) setSelectedPrimitive(null);
        return;
      }
      if (root && (VALID_VIEWS as readonly string[]).includes(root)) {
        setView(root as ViewId);
        if (root !== "inventory") setSelectedSkillId(null);
        if (root !== "primitives") setSelectedPrimitive(null);
        if (root !== "sessions") setSelectedSessionDetail(null);
      }
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
  }, []);

  useEffect(() => {
    const nextHash = buildLocationHash({
      view,
      selectedSkillId,
      primitiveTab,
      selectedPrimitiveName: selectedPrimitive?.name ?? null,
      selectedSessionId: selectedSessionDetail?.id ?? null,
    });
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, "", nextHash);
    }
  }, [primitiveTab, selectedPrimitive, selectedSessionDetail, selectedSkillId, view]);

  useEffect(() => {
    if (!installTarget) {
      setInstallPreview(null);
      return;
    }
    let cancelled = false;
    void daemonClient
      .previewInstall({
        source: installTarget.source,
        skillName: installTarget.skillId,
        manager: installManager,
        scope: installScope,
        ...(installScope === "project" && installProjectPath
          ? { projectPath: installProjectPath }
          : {}),
      })
      .then((p) => {
        if (!cancelled) setInstallPreview(p);
      })
      .catch(() => {
        if (!cancelled) setInstallPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [installManager, installProjectPath, installScope, installTarget]);

  const toggleSort = (col: SortColumn) => {
    const nextDir: SortDirection =
      sortCol === col && sortDir === "ascending" ? "descending" : "ascending";
    setSortCol(col);
    setSortDir(nextDir);
    setLiveAnnouncement(`Sorted by ${col}, ${nextDir}`);
  };

  const harnessCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!data) return counts;
    for (const s of data.snapshot.skills) {
      const uniqueH = new Set(s.exposures.map((e) => e.harnessId));
      for (const h of uniqueH) {
        counts.set(h, (counts.get(h) ?? 0) + 1);
      }
    }
    return counts;
  }, [data]);

  const authorList = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.snapshot.skills.map((s) => s.provenance.author))).sort((a, b) =>
      collator.compare(a, b),
    );
  }, [data]);

  const profileList = useMemo(() => {
    const names = new Set<string>();
    for (const p of profilesData?.profiles ?? []) {
      names.add(p.name);
    }
    for (const s of data?.snapshot.skills ?? []) {
      for (const e of s.exposures) {
        if (e.profile) names.add(e.profile);
      }
    }
    return Array.from(names).sort((a, b) => collator.compare(a, b));
  }, [data, profilesData]);

  const filteredSkills: readonly SkillRecord[] = useMemo(() => {
    if (!data) return [];
    const list = data.snapshot.skills.filter((s) => {
      if (harnessFilter !== "all" && !s.exposures.some((e) => e.harnessId === harnessFilter)) {
        return false;
      }
      if (
        profileFilter !== "all" &&
        !s.exposures.some((e) => (e.profile ?? "default") === profileFilter)
      ) {
        return false;
      }
      if (scopeFilter !== "all" && !s.exposures.some((e) => e.scope === scopeFilter)) {
        return false;
      }
      if (authorFilter !== "all" && s.provenance.author !== authorFilter) {
        return false;
      }
      if (managerFilter !== "all" && s.provenance.owningManager !== managerFilter) return false;
      if (healthFilter === "broken" && !s.hasBrokenLinks) return false;
      if (healthFilter === "drift" && !s.hasDrift) return false;
      if (healthFilter === "duplicates" && !s.duplicates) return false;
      if (healthFilter === "unused" && (s.usage?.activationCount ?? 0) > 0) return false;
      if (healthFilter === "updates" && !s.provenance.updateStatus.updateAvailable) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        s.name.toLowerCase().includes(q) ||
        s.provenance.author.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      );
    });

    const factor = sortDir === "ascending" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortCol) {
        case "name":
          return factor * collator.compare(a.name, b.name);
        case "author":
          return factor * collator.compare(a.provenance.author, b.provenance.author);
        case "manager":
          return factor * collator.compare(a.provenance.owningManager, b.provenance.owningManager);
        case "descTokens":
          return factor * (a.tokens.descriptionTokens - b.tokens.descriptionTokens);
        case "fullTokens":
          return factor * (a.tokens.fullTokens - b.tokens.fullTokens);
        case "projects":
          return factor * (a.projectCount - b.projectCount);
      }
    });
  }, [
    authorFilter,
    data,
    harnessFilter,
    healthFilter,
    managerFilter,
    profileFilter,
    scopeFilter,
    search,
    sortCol,
    sortDir,
  ]);

  const pageCount = Math.max(1, Math.ceil(filteredSkills.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pagedSkills = showAll
    ? filteredSkills
    : filteredSkills.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const selectedSkill = useMemo(
    () => data?.snapshot.skills.find((s) => s.id === selectedSkillId) ?? null,
    [data, selectedSkillId],
  );

  const buildRemoveRequest = (ctx: RemoveModalContext) => ({
    scope: ctx.scope,
    ...(ctx.skillId ? { skillId: ctx.skillId } : {}),
    ...(ctx.author ? { author: ctx.author } : {}),
    targetScope: ctx.targetScope,
    ...(ctx.targetScope === "selected-projects" ? { projectPaths: ctx.selectedProjects } : {}),
  });

  const openRemovePreview = async (
    skill: SkillRecord,
    overrideScope?: "all" | "global" | "project",
  ) => {
    const hasGlobal = skill.exposures.some((e) => e.scope === "global");
    const availableProjects = skill.projectPaths;
    const targetScope: "all" | "global" | "project" =
      overrideScope ??
      (hasGlobal && availableProjects.length > 0
        ? "all"
        : availableProjects.length > 0
          ? "project"
          : "global");
    const removeContext: RemoveModalContext = {
      scope: "skill",
      skillId: skill.id,
      availableProjects,
      hasGlobal,
      targetScope,
      selectedProjects: availableProjects,
    };
    const req = buildRemoveRequest(removeContext);
    const preview = await daemonClient.previewRemove(req);
    setPreviewModal({ preview, execute: () => daemonClient.executeRemove(req), removeContext });
  };

  const openRemoveExposurePreview = async (skill: SkillRecord, exposurePath: string) => {
    const exp = skill.exposures.find((e) => e.path === exposurePath);
    const hasGlobal = skill.exposures.some((e) => e.scope === "global");
    const availableProjects = skill.projectPaths;
    const targetScope: "all" | "global" | "project" | "selected-projects" =
      exp?.scope === "global" ? "global" : exp?.projectRoot ? "selected-projects" : "project";
    const selectedProjects = exp?.projectRoot ? [exp.projectRoot] : availableProjects;
    const removeContext: RemoveModalContext = {
      scope: "skill",
      skillId: skill.id,
      availableProjects,
      hasGlobal,
      targetScope,
      selectedProjects,
    };
    const req = { skillId: skill.id, exposurePath };
    const preview = await daemonClient.previewRemove(req);
    setPreviewModal({ preview, execute: () => daemonClient.executeRemove(req), removeContext });
  };

  const openRemoveSourcePreview = async (author: string) => {
    const matching =
      data?.snapshot.skills.filter(
        (s) => s.provenance.author.toLowerCase() === author.toLowerCase(),
      ) ?? [];
    const hasGlobal = matching.some((s) => s.exposures.some((e) => e.scope === "global"));
    const availableProjects = Array.from(new Set(matching.flatMap((s) => s.projectPaths))).sort();
    const targetScope: "all" | "global" | "project" =
      hasGlobal && availableProjects.length > 0
        ? "all"
        : availableProjects.length > 0
          ? "project"
          : "global";
    const removeContext: RemoveModalContext = {
      scope: "author",
      author,
      availableProjects,
      hasGlobal,
      targetScope,
      selectedProjects: availableProjects,
    };
    const req = buildRemoveRequest(removeContext);
    const preview = await daemonClient.previewRemove(req);
    setPreviewModal({ preview, execute: () => daemonClient.executeRemove(req), removeContext });
  };

  const updateRemoveContext = async (nextCtx: RemoveModalContext) => {
    const req = buildRemoveRequest(nextCtx);
    const preview = await daemonClient.previewRemove(req);
    setPreviewModal({
      preview,
      execute: () => daemonClient.executeRemove(req),
      removeContext: nextCtx,
    });
  };

  const openUpgradePreview = async (scope: "all" | "author" | "skill", value?: string) => {
    const req =
      scope === "all"
        ? { scope }
        : scope === "author"
          ? { scope, ...(value ? { author: value } : {}) }
          : { scope, ...(value ? { skillId: value } : {}) };
    const preview = await daemonClient.previewUpgrade(req);
    setPreviewModal({ preview, execute: () => daemonClient.executeUpgrade(req) });
  };

  const openMigratePreview = async (skillIds: readonly string[]) => {
    const req = { skillIds, cleanupLegacyLockfiles: true };
    const preview = await daemonClient.previewMigrateToApm(req);
    setPreviewModal({ preview, execute: () => daemonClient.executeMigrateToApm(req) });
  };

  const applyMutationToLocalState = useCallback(
    (preview: DryRunPreview, removeCtx?: RemoveModalContext) => {
      const targetIds = new Set(preview.targetSkillIds);
      if (targetIds.size === 0 && preview.action !== "upgrade") return;

      setData((prev) => {
        if (!prev) return prev;
        let nextSkills = prev.snapshot.skills;

        if (preview.action === "remove") {
          nextSkills = prev.snapshot.skills
            .map((s) => {
              if (!targetIds.has(s.id)) return s;
              if (!removeCtx || removeCtx.targetScope === "all") return null;
              const remaining = s.exposures.filter((e) => {
                if (removeCtx.targetScope === "global") return e.scope !== "global";
                if (removeCtx.targetScope === "project") return e.scope !== "project";
                if (removeCtx.targetScope === "selected-projects") {
                  return (
                    e.scope !== "project" ||
                    !removeCtx.selectedProjects.some((p) => e.path.startsWith(p))
                  );
                }
                return false;
              });
              if (remaining.length === 0) return null;
              const nextProjectPaths =
                removeCtx.targetScope === "project"
                  ? []
                  : removeCtx.targetScope === "selected-projects"
                    ? s.projectPaths.filter((p) => !removeCtx.selectedProjects.includes(p))
                    : s.projectPaths;
              return {
                ...s,
                exposures: remaining,
                projectPaths: nextProjectPaths,
                projectCount: nextProjectPaths.length,
              };
            })
            .filter((s): s is SkillRecord => s !== null);
        } else if (preview.action === "migrate-to-apm") {
          nextSkills = prev.snapshot.skills.map((s) =>
            targetIds.has(s.id)
              ? { ...s, provenance: { ...s.provenance, owningManager: "apm" } }
              : s,
          );
        } else if (preview.action === "upgrade") {
          nextSkills = prev.snapshot.skills.map((s) =>
            targetIds.size === 0 || targetIds.has(s.id)
              ? {
                  ...s,
                  provenance: {
                    ...s.provenance,
                    updateStatus: { ...s.provenance.updateStatus, updateAvailable: false },
                  },
                }
              : s,
          );
        }

        return {
          ...prev,
          snapshot: {
            ...prev.snapshot,
            skills: nextSkills,
          },
        };
      });

      if (preview.action === "remove") {
        setCleanupCandidates((prev) => prev.filter((c) => !targetIds.has(c.skillId)));
        if (selectedSkillId && targetIds.has(selectedSkillId)) {
          if (!removeCtx || removeCtx.targetScope === "all") {
            navigateWithTransition(() => setSelectedSkillId(null), "list-heading");
          }
        }
      } else if (preview.action === "migrate-to-apm") {
        setCleanupCandidates((prev) =>
          prev.filter((c) => !(targetIds.has(c.skillId) && c.recommendedAction !== "remove")),
        );
      }
    },
    [selectedSkillId],
  );

  const openPrimitiveActionPreview = async (req: PrimitiveActionRequest) => {
    const preview = await daemonClient.previewPrimitiveAction(req);
    setPreviewModal({
      preview,
      execute: async () => {
        const res = await daemonClient.executePrimitiveAction(req);
        if (res.success) {
          setPrimitivesData((prev) => {
            if (!prev) return prev;
            if (req.action === "remove") {
              const filterOut = <T extends { name: string }>(arr: readonly T[]) =>
                arr.filter((item) => item.name !== req.name);
              const mcpServers = req.kind === "mcp" ? filterOut(prev.mcpServers) : prev.mcpServers;
              const commands = req.kind === "command" ? filterOut(prev.commands) : prev.commands;
              const prompts = req.kind === "prompt" ? filterOut(prev.prompts) : prev.prompts;
              const hooks = req.kind === "hook" ? filterOut(prev.hooks) : prev.hooks;
              const lsps = req.kind === "lsp" ? filterOut(prev.lsps) : prev.lsps;
              const all = [...mcpServers, ...commands, ...prompts, ...hooks, ...lsps];
              return {
                ...prev,
                mcpServers,
                commands,
                prompts,
                hooks,
                lsps,
                summary: {
                  totalPrimitives: all.length,
                  driftedCount: all.filter((e) => e.hasDrift).length,
                  totalEstimatedTokens: all.reduce((sum, e) => sum + e.estimatedTokens, 0),
                },
              };
            }
            if (req.action === "migrate-to-apm") {
              const markApm = <T extends { name: string; owningManager: string }>(
                arr: readonly T[],
              ) =>
                arr.map((item) =>
                  item.name === req.name ? { ...item, owningManager: "apm" as const } : item,
                );
              return {
                ...prev,
                mcpServers: req.kind === "mcp" ? markApm(prev.mcpServers) : prev.mcpServers,
                commands: req.kind === "command" ? markApm(prev.commands) : prev.commands,
                prompts: req.kind === "prompt" ? markApm(prev.prompts) : prev.prompts,
                hooks: req.kind === "hook" ? markApm(prev.hooks) : prev.hooks,
                lsps: req.kind === "lsp" ? markApm(prev.lsps) : prev.lsps,
              };
            }
            return prev;
          });
          if (req.action === "remove" && selectedPrimitive?.name === req.name) {
            navigateWithTransition(() => setSelectedPrimitive(null), "list-heading");
          }
        }
        return res;
      },
    });
  };

  const handleHookCleanupDone = (res: ActionResult) => {
    const msg = res.success
      ? "Hook cleanup executed successfully."
      : `Hook cleanup failed: ${res.errors.join("; ")}`;
    setBanner(msg);
    setLiveAnnouncement(msg);
    if (res.success) {
      void daemonClient
        .getHooks(true)
        .then(setHooksData)
        .catch(() => undefined);
      void daemonClient
        .getPrimitives()
        .then(setPrimitivesData)
        .catch(() => undefined);
      void daemonClient
        .getNotifications(true)
        .then(setNotificationsData)
        .catch(() => undefined);
    }
  };

  const toggleSidebarSection = (section: "monitor" | "primitives" | "maintain" | "harnesses") => {
    setCollapsedSidebarSections((prev) => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      return next;
    });
  };

  const resetFilters = () => {
    setSearch("");
    setHarnessFilter("all");
    setProfileFilter("all");
    setScopeFilter("all");
    setAuthorFilter("all");
    setManagerFilter("all");
    setHealthFilter("all");
    setPage(0);
  };

  const brokenCount = data?.snapshot.skills.filter((s) => s.hasBrokenLinks).length ?? 0;
  const driftCount = data?.snapshot.skills.filter((s) => s.hasDrift).length ?? 0;
  const duplicatesCount = data?.snapshot.skills.filter((s) => Boolean(s.duplicates)).length ?? 0;
  const unusedCount =
    data?.snapshot.skills.filter((s) => (s.usage?.activationCount ?? 0) === 0).length ?? 0;
  const updatesCount =
    data?.snapshot.skills.filter((s) => s.provenance.updateStatus.updateAvailable).length ?? 0;

  const contextStats = useMemo((): readonly {
    label: string;
    value: string;
    icon: typeof Layers;
  }[] => {
    if (!data) return [];
    switch (view) {
      case "home": {
        const activeCount = data.snapshot.skills.filter(
          (s) => (s.usage?.activationCount ?? 0) > 0,
        ).length;
        return [
          {
            label: "Total Skills",
            value: `${data.snapshot.skills.length} (${activeCount} active)`,
            icon: Layers,
          },
          {
            label: "Token Footprint (Desc)",
            value: `${data.telemetry.totalTokens.descriptionTokens.toLocaleString()} / ${data.telemetry.projectTokens.descriptionTokens.toLocaleString()}`,
            icon: Cpu,
          },
          {
            label: "Drift / Duplicates",
            value: `${driftCount} / ${duplicatesCount}`,
            icon: GitCompare,
          },
          {
            label: "Cleanup Candidates",
            value: String(cleanupCandidates.length),
            icon: Sparkles,
          },
        ];
      }
      case "inventory": {
        const descSum = filteredSkills.reduce((acc, s) => acc + s.tokens.descriptionTokens, 0);
        const fullSum = filteredSkills.reduce((acc, s) => acc + s.tokens.fullTokens, 0);
        const alerts = filteredSkills.filter((s) => s.hasBrokenLinks || s.hasDrift).length;
        return [
          {
            label: harnessFilter === "all" ? "Matching Skills" : `${harnessFilter} Skills`,
            value:
              filteredSkills.length === data.snapshot.skills.length
                ? String(filteredSkills.length)
                : `${filteredSkills.length} / ${data.snapshot.skills.length}`,
            icon: Layers,
          },
          { label: "Desc Tokens", value: descSum.toLocaleString(), icon: Cpu },
          { label: "Full Tokens", value: fullSum.toLocaleString(), icon: FileText },
          { label: "Broken / Drift", value: String(alerts), icon: AlertTriangle },
        ];
      }
      case "cleanup": {
        const impact = cleanupPreview?.impact;
        return [
          {
            label: "Cleanup Candidates",
            value: String(cleanupCandidates.length),
            icon: Sparkles,
          },
          {
            label: "Queued Actions",
            value: impact
              ? `${impact.selectedCount} (${impact.removeCount} rm · ${impact.migrateCount} apm)`
              : String(cleanupQueue.length),
            icon: Trash2,
          },
          {
            label: "Est. Desc Freed",
            value: impact
              ? `-${impact.tokensSavedDesc.toLocaleString()} (-${impact.tokensSavedDescPct}%)`
              : "0 (0%)",
            icon: Cpu,
          },
          {
            label: "Est. Full Freed",
            value: impact
              ? `-${impact.tokensSavedFull.toLocaleString()} (-${impact.tokensSavedFullPct}%)`
              : "0 (0%)",
            icon: FileText,
          },
        ];
      }
      case "tokens": {
        if (tokensTab === "requests" && usageMetricsData) {
          return [
            {
              label: "Total Tokens",
              value: usageMetricsData.totalTokensProcessed.toLocaleString(),
              icon: Cpu,
            },
            {
              label: "Est. Cost",
              value: `$${usageMetricsData.estimatedCostUsd.toFixed(2)}`,
              icon: Sparkles,
            },
            {
              label: "Requests / Active Days",
              value: `${usageMetricsData.totalRequests.toLocaleString()} / ${usageMetricsData.activeDays}d`,
              icon: Clock,
            },
            {
              label: "Cache Hit Rate",
              value: `${usageMetricsData.cacheHitRatePct}%`,
              icon: Layers,
            },
          ];
        }
        const topHarness = data.telemetry.byHarness[0];
        const heaviestProject = data.telemetry.byProject[0];
        return [
          {
            label: "Global / User (Desc / Full)",
            value: `${data.telemetry.totalTokens.descriptionTokens.toLocaleString()} / ${data.telemetry.totalTokens.fullTokens.toLocaleString()}`,
            icon: Globe,
          },
          {
            label: "Projects (Desc / Full)",
            value: `${data.telemetry.projectTokens.descriptionTokens.toLocaleString()} / ${data.telemetry.projectTokens.fullTokens.toLocaleString()}`,
            icon: FolderGit2,
          },
          {
            label: "Top Harness (Desc)",
            value: topHarness
              ? `${topHarness.harnessId} (${topHarness.tokens.descriptionTokens.toLocaleString()})`
              : "—",
            icon: Cpu,
          },
          {
            label: "Heaviest Project",
            value: heaviestProject
              ? `${heaviestProject.projectRoot.split("/").pop() || heaviestProject.projectRoot} (${heaviestProject.tokens.fullTokens.toLocaleString()})`
              : "—",
            icon: Flame,
          },
        ];
      }
      case "projects": {
        const projSkills = data.snapshot.skills.filter((s) => s.projectCount > 0);
        const uniqueProjects = new Set(projSkills.flatMap((s) => s.projectPaths)).size;
        const drifted = projSkills.filter((s) => s.hasDrift).length;
        const inSync = projSkills.length - drifted;
        return [
          { label: "Skills in Projects", value: String(projSkills.length), icon: Layers },
          { label: "Unique Workspaces", value: String(uniqueProjects), icon: FolderGit2 },
          { label: "In Sync", value: String(inSync), icon: CheckCircle2 },
          { label: "Drifted", value: String(drifted), icon: GitCompare },
        ];
      }
      case "sources": {
        const installed = data.sources.reduce((acc, s) => acc + s.installedCount, 0);
        const available = data.sources.reduce((acc, s) => acc + s.availableCount, 0);
        const deprecated = data.sources.reduce((acc, s) => acc + s.deprecatedCount, 0);
        return [
          { label: "Sources / Repos", value: String(data.sources.length), icon: Package },
          { label: "Installed", value: String(installed), icon: CheckCircle2 },
          { label: "Available", value: String(available), icon: Plus },
          { label: "Deprecated", value: String(deprecated), icon: AlertTriangle },
        ];
      }
      case "discover": {
        const skillsList = discoverData?.skills ?? [];
        const installedCount = skillsList.filter((s) => s.isInstalled).length;
        const topInstalls = skillsList.reduce((max, s) => Math.max(max, s.installs), 0);
        return [
          { label: "Discovered", value: String(skillsList.length), icon: Compass },
          { label: "Source", value: discoverData?.provider ?? "skills.sh", icon: Globe },
          { label: "Already Installed", value: String(installedCount), icon: CheckCircle2 },
          { label: "Top Installs", value: topInstalls.toLocaleString(), icon: Flame },
        ];
      }
      case "sessions": {
        const harnessesCount = new Set(sessionsData.map((s) => s.harnessId)).size;
        const projectsCount = new Set(sessionsData.map((s) => s.projectFolder).filter(Boolean))
          .size;
        const totalMsgs = sessionsData.reduce((acc, s) => acc + s.messageCount, 0);
        return [
          { label: "Recent Sessions", value: String(sessionsData.length), icon: History },
          { label: "Active Harnesses", value: String(harnessesCount), icon: Boxes },
          { label: "Workspaces", value: String(projectsCount), icon: FolderGit2 },
          { label: "Head Messages", value: totalMsgs.toLocaleString(), icon: FileText },
        ];
      }
      case "apm": {
        const manifests = apmData?.manifests ?? [];
        const lockedCount = manifests.filter((m) => m.hasLockfile).length;
        return [
          { label: "APM Manifests", value: String(apmData?.totalManifests ?? 0), icon: Boxes },
          {
            label: "Dependencies",
            value: String(apmData?.totalDependencies ?? 0),
            icon: Package,
          },
          {
            label: "Outdated",
            value: String(apmData?.outdatedCount ?? 0),
            icon: AlertTriangle,
          },
          { label: "Locked Manifests", value: String(lockedCount), icon: CheckCircle2 },
        ];
      }
      case "primitives": {
        return [
          {
            label: "MCP Servers",
            value: String(primitivesData?.mcpServers.length ?? 0),
            icon: Boxes,
          },
          {
            label: "Commands",
            value: String(primitivesData?.commands.length ?? 0),
            icon: FileText,
          },
          {
            label: "Hooks (Broken)",
            value: `${hooksData?.total ?? primitivesData?.hooks.length ?? 0} (${hooksData?.brokenCount ?? 0})`,
            icon: Layers,
          },
          {
            label: "Prompts & LSPs",
            value: String(
              (primitivesData?.prompts.length ?? 0) + (primitivesData?.lsps.length ?? 0),
            ),
            icon: Cpu,
          },
        ];
      }
    }
  }, [
    apmData,
    cleanupCandidates.length,
    cleanupPreview,
    cleanupQueue.length,
    data,
    discoverData,
    driftCount,
    duplicatesCount,
    filteredSkills,
    harnessFilter,
    hooksData,
    primitivesData,
    sessionsData,
    tokensTab,
    usageMetricsData,
    view,
  ]);

  const isDetailActive =
    (view === "inventory" && Boolean(selectedSkill)) ||
    (view === "primitives" && Boolean(selectedPrimitive)) ||
    (view === "sessions" && Boolean(selectedSessionDetail));

  return (
    <div className="layout">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <aside className="sidebar">
        <div className="brand">
          <div className="brand-left">
            <svg width={16} height={16} viewBox="0 0 64 64" fill="none" aria-hidden="true">
              <path
                d="M18 18v28M46 18v28M18 32h28"
                stroke="var(--accent-text)"
                strokeWidth="6.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="18" cy="18" r="5.5" fill="var(--accent-text)" />
              <circle cx="46" cy="46" r="5.5" fill="var(--accent-text)" />
              <circle cx="32" cy="32" r="4.5" fill="currentColor" />
            </svg>
            <span>harness-control</span>
          </div>
          <button
            type="button"
            className="btn"
            style={{ minBlockSize: 22, padding: "2px 6px", fontSize: 10.5 }}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? (
              <Sun size={12} aria-hidden="true" />
            ) : (
              <Moon size={12} aria-hidden="true" />
            )}
            <span>{theme === "dark" ? "LIGHT" : "DARK"}</span>
          </button>
        </div>

        <nav aria-label="Monitor views">
          <button
            type="button"
            className="nav-group-toggle"
            aria-expanded={!collapsedSidebarSections.has("monitor")}
            onClick={() => toggleSidebarSection("monitor")}
          >
            <span>Monitor</span>
            {collapsedSidebarSections.has("monitor") ? (
              <ChevronRight size={12} aria-hidden="true" />
            ) : (
              <ChevronDown size={12} aria-hidden="true" />
            )}
          </button>
          {!collapsedSidebarSections.has("monitor") && (
            <ul className="nav-list">
              {(["home", "sessions", "tokens"] as const).map((id) => {
                const Icon = VIEW_ICONS[id];
                return (
                  <li key={id}>
                    <button
                      type="button"
                      className="nav-btn"
                      aria-current={view === id ? "page" : undefined}
                      onClick={() => setView(id)}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                        <Icon size={13} aria-hidden="true" />
                        <span>{VIEW_TITLES[id]}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <nav className="primitives-nav" aria-label="Primitives">
          <button
            type="button"
            className="nav-group-toggle"
            aria-expanded={!collapsedSidebarSections.has("primitives")}
            onClick={() => toggleSidebarSection("primitives")}
          >
            <span>Primitives</span>
            {collapsedSidebarSections.has("primitives") ? (
              <ChevronRight size={12} aria-hidden="true" />
            ) : (
              <ChevronDown size={12} aria-hidden="true" />
            )}
          </button>
          {!collapsedSidebarSections.has("primitives") && (
            <ul className="nav-list">
              {PRIMITIVE_NAV.map((p) => {
                const isActive =
                  (p.id === "skill" && view === "inventory") ||
                  (view === "primitives" && primitiveTab === p.id);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="nav-btn"
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => {
                        if (p.id === "skill") {
                          setView("inventory");
                        } else {
                          setPrimitiveTab(p.id);
                          setView("primitives");
                        }
                      }}
                    >
                      <span>{p.label}</span>
                      {p.id === "skill" && data && (
                        <span className="count-pill">{data.snapshot.skills.length}</span>
                      )}
                      {p.id !== "skill" && primitivesData && (
                        <span className="count-pill">
                          {p.id === "mcp"
                            ? primitivesData.mcpServers.length
                            : p.id === "command"
                              ? primitivesData.commands.length
                              : p.id === "prompt"
                                ? primitivesData.prompts.length
                                : p.id === "hook"
                                  ? primitivesData.hooks.length
                                  : primitivesData.lsps.length}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <nav aria-label="Maintenance views">
          <button
            type="button"
            className="nav-group-toggle"
            aria-expanded={!collapsedSidebarSections.has("maintain")}
            onClick={() => toggleSidebarSection("maintain")}
          >
            <span>Maintain</span>
            {collapsedSidebarSections.has("maintain") ? (
              <ChevronRight size={12} aria-hidden="true" />
            ) : (
              <ChevronDown size={12} aria-hidden="true" />
            )}
          </button>
          {!collapsedSidebarSections.has("maintain") && (
            <ul className="nav-list">
              {(["cleanup", "apm", "projects", "discover", "sources"] as const).map((id) => {
                const Icon = VIEW_ICONS[id];
                return (
                  <li key={id}>
                    <button
                      type="button"
                      className="nav-btn"
                      aria-current={view === id ? "page" : undefined}
                      onClick={() => setView(id)}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                        <Icon size={13} aria-hidden="true" />
                        <span>{VIEW_TITLES[id]}</span>
                      </span>
                      {id === "cleanup" && cleanupCandidates.length > 0 && (
                        <span className="count-pill">{cleanupCandidates.length}</span>
                      )}
                      {id === "apm" && (apmData?.outdatedCount ?? 0) > 0 && (
                        <span className="count-pill">{apmData?.outdatedCount}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        {data && (view === "inventory" || view === "primitives" || view === "projects") && (
          <nav className="harness-sidebar-nav" aria-label="Global harnesses">
            <button
              type="button"
              className="nav-group-toggle"
              aria-expanded={!collapsedSidebarSections.has("harnesses")}
              onClick={() => toggleSidebarSection("harnesses")}
            >
              <span>Harnesses ({data.harnesses.length})</span>
              {collapsedSidebarSections.has("harnesses") ? (
                <ChevronRight size={12} aria-hidden="true" />
              ) : (
                <ChevronDown size={12} aria-hidden="true" />
              )}
            </button>
            {!collapsedSidebarSections.has("harnesses") && (
              <>
                <div className="sidebar-search-wrap">
                  <Search size={12} className="sidebar-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    className="sidebar-search-input"
                    placeholder="Filter harnesses..."
                    aria-label="Filter harnesses"
                    value={harnessSearch}
                    onChange={(e) => setHarnessSearch(e.target.value)}
                  />
                </div>
                <ul className="nav-list">
                  {!harnessSearch.trim() && (
                    <li>
                      <button
                        type="button"
                        className="nav-btn"
                        aria-pressed={harnessFilter === "all"}
                        onClick={() => {
                          setHarnessFilter("all");
                          setView("inventory");
                          setPage(0);
                        }}
                      >
                        <span>All Harnesses</span>
                        <span className="count-pill">{data.snapshot.skills.length}</span>
                      </button>
                    </li>
                  )}
                  {data.harnesses
                    .filter((h) => {
                      const count = harnessCounts.get(h.id) ?? 0;
                      const q = harnessSearch.trim().toLowerCase();
                      if (q) {
                        return (
                          h.displayName.toLowerCase().includes(q) || h.id.toLowerCase().includes(q)
                        );
                      }
                      return showEmptyHarnesses || count > 0 || harnessFilter === h.id;
                    })
                    .map((h) => {
                      const count = harnessCounts.get(h.id) ?? 0;
                      return (
                        <li key={h.id}>
                          <button
                            type="button"
                            className="nav-btn"
                            aria-pressed={harnessFilter === h.id}
                            onClick={() => {
                              setHarnessFilter(h.id);
                              setView("inventory");
                              setPage(0);
                            }}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                              <HarnessIcon harnessId={h.id} size={13} />
                              <span>{h.displayName}</span>
                            </span>
                            <span className="count-pill">{count}</span>
                          </button>
                        </li>
                      );
                    })}
                </ul>
                {!harnessSearch.trim() && (
                  <button
                    type="button"
                    className="mt-1 w-full rounded px-2 py-1 text-left text-[11px] text-[var(--muted)] hover:bg-[var(--panel-hover)] hover:text-[var(--fg)] cursor-pointer"
                    onClick={() => setShowEmptyHarnesses((v) => !v)}
                  >
                    {showEmptyHarnesses
                      ? "Hide empty harnesses"
                      : `Show all ${data.harnesses.length} harnesses`}
                  </button>
                )}
              </>
            )}
          </nav>
        )}

        <div style={{ display: "grid", gap: 8, marginTop: "auto" }}>
          <button
            type="button"
            className="btn"
            style={{ width: "100%", justifyContent: "space-between" }}
            onClick={() => setProfilesModalOpen(true)}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
              <UserCog size={13} aria-hidden="true" />
              <span>Profiles</span>
            </span>
            <span className="count-pill">
              {profilesData?.profiles.length ?? profileList.length}
            </span>
          </button>

          <div className="panel" style={{ padding: "8px 10px" }}>
            <div className="nav-group-label" style={{ padding: 0, marginBottom: 4 }}>
              Core Daemon
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
              {daemonStatus && <span className="daemon-dot" aria-hidden="true" />}
              <span className={`badge ${daemonStatus ? "ok" : "danger"}`}>
                {daemonStatus ? "ONLINE" : "OFFLINE"}
              </span>
              {daemonStatus && (
                <span className="mono" style={{ color: "var(--muted)" }}>
                  :{daemonStatus.port}
                </span>
              )}
            </div>
            {daemonStatus && (
              <div className="mono" style={{ color: "var(--muted)", fontSize: 10.5 }}>
                pid {daemonStatus.pid} · up {daemonStatus.uptimeSeconds}s
              </div>
            )}
          </div>
        </div>
      </aside>

      <main id="main-content" tabIndex={-1} className="main">
        <div role="status" className="visually-hidden">
          {liveAnnouncement}
        </div>

        {!isDetailActive && (
          <header className="topbar">
            <div>
              <h1 id="list-heading" tabIndex={-1}>
                {VIEW_TITLES[view]}
                {view === "inventory" && harnessFilter !== "all" ? ` / ${harnessFilter}` : ""}
              </h1>
              <span className="text-[12.5px] text-[var(--muted)]">
                {view === "inventory" && data
                  ? `${data.snapshot.harnessesScanned.length} harnesses · ${filteredSkills.length} matching`
                  : VIEW_SUBTITLES[view]}
              </span>
            </div>
            <div className="toolbar">
              {(view === "inventory" || view === "primitives") && profileList.length > 0 && (
                <FilterSelect
                  ariaLabel="Filter by harness profile"
                  value={profileFilter}
                  onValueChange={(v) => {
                    setProfileFilter(v);
                    setPage(0);
                  }}
                  options={[
                    { value: "all", label: "All Profiles" },
                    ...profileList.map((p) => ({ value: p, label: `@${p}` })),
                  ]}
                />
              )}
              <button
                type="button"
                className="btn"
                onClick={() => setProfilesModalOpen(true)}
                title="Manage detected and custom harness profile directories"
              >
                <UserCog size={13} aria-hidden="true" />
                <span>Profiles ({profilesData?.profiles.length ?? profileList.length})</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setSettingsOpen(true)}
                aria-label="Open settings"
                title="Settings"
              >
                <Settings size={13} aria-hidden="true" />
                <span>Settings</span>
              </button>
              <NotificationsCenterButton
                notifications={notificationsData}
                onClick={() => {
                  setNotificationsInitialKind("all");
                  setNotificationsOpen(true);
                }}
              />
              {view === "inventory" && (
                <div className="chip-group" role="group" aria-label="Layout mode">
                  <button
                    type="button"
                    className={`btn ${layoutMode === "list" ? "active-chip" : ""}`}
                    aria-pressed={layoutMode === "list"}
                    onClick={() => setLayoutMode("list")}
                  >
                    <ListIcon size={12} aria-hidden="true" />
                    <span>List</span>
                  </button>
                  <button
                    type="button"
                    className={`btn ${layoutMode === "cards" ? "active-chip" : ""}`}
                    aria-pressed={layoutMode === "cards"}
                    onClick={() => setLayoutMode("cards")}
                  >
                    <LayoutGrid size={12} aria-hidden="true" />
                    <span>Cards</span>
                  </button>
                </div>
              )}
              {(view === "home" || view === "inventory") && cleanupCandidates.length > 0 && (
                <button
                  type="button"
                  className="btn"
                  disabled={!data || loading}
                  onClick={() => setView("cleanup")}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>Cleanup ({cleanupCandidates.length})</span>
                </button>
              )}
              {(view === "home" || view === "inventory" || view === "cleanup") && (
                <button
                  type="button"
                  className="btn"
                  disabled={!data || loading}
                  onClick={() => void openUpgradePreview("all")}
                >
                  <ArrowUpCircle size={13} aria-hidden="true" />
                  <span>Upgrade All</span>
                </button>
              )}
              <button
                type="button"
                className="btn primary"
                disabled={loading}
                onClick={() => void load(true)}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>
                  {loading
                    ? "Scanning..."
                    : view === "sessions" || view === "tokens"
                      ? "Refresh"
                      : "Rescan"}
                </span>
              </button>
            </div>
          </header>
        )}

        {banner && (
          <div className="banner" role="status">
            <span>{banner}</span>
            <button type="button" className="btn" onClick={() => setBanner(null)}>
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div className="banner error" role="alert">
            <span>Daemon unavailable: {error}. Start it with `task dev:server`.</span>
            <button type="button" className="btn" onClick={() => void load(false)}>
              Retry
            </button>
          </div>
        )}

        {data && !isDetailActive && (
          <section className="stats-strip" aria-label={`${VIEW_TITLES[view]} metrics`}>
            {contextStats.map((stat) => {
              const Icon = stat.icon;
              return (
                <div key={stat.label} className="stat-tile">
                  <div
                    className="stat-label"
                    style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                  >
                    <Icon size={11} aria-hidden="true" />
                    <span>{stat.label}</span>
                  </div>
                  <div className="stat-value">{stat.value}</div>
                </div>
              );
            })}
          </section>
        )}

        {loading && !data && (
          <div className="panel" aria-busy="true" aria-label="Loading inventory">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        )}

        {view === "home" && data && (
          <OverviewPage
            data={data}
            brokenCount={brokenCount}
            driftCount={driftCount}
            duplicatesCount={duplicatesCount}
            unusedCount={unusedCount}
            cleanupCandidatesCount={cleanupCandidates.length}
            onNavigateView={setView}
            onSelectSkill={(id) => {
              setView("inventory");
              setSelectedSkillId(id);
            }}
            onOpenUpgradeAll={() => void openUpgradePreview("all")}
          />
        )}

        {view === "inventory" && data && (
          <SkillsPage
            data={data}
            filteredSkills={filteredSkills}
            pagedSkills={pagedSkills}
            selectedSkill={selectedSkill}
            search={search}
            onSearchChange={setSearch}
            managerFilter={managerFilter}
            onManagerFilterChange={setManagerFilter}
            authorFilter={authorFilter}
            onAuthorFilterChange={setAuthorFilter}
            authorList={authorList}
            profileFilter={profileFilter}
            onProfileFilterChange={setProfileFilter}
            profileList={profileList}
            scopeFilter={scopeFilter}
            onScopeFilterChange={setScopeFilter}
            healthFilter={healthFilter}
            onHealthFilterChange={setHealthFilter}
            sortCol={sortCol}
            sortDir={sortDir}
            onToggleSort={toggleSort}
            layoutMode={layoutMode}
            pageSize={PAGE_SIZE}
            safePage={safePage}
            pageCount={pageCount}
            showAll={showAll}
            onPageChange={setPage}
            onResetPage={() => setPage(0)}
            onToggleShowAll={() => setShowAll((s) => !s)}
            onResetFilters={resetFilters}
            brokenCount={brokenCount}
            driftCount={driftCount}
            duplicatesCount={duplicatesCount}
            unusedCount={unusedCount}
            updatesCount={updatesCount}
            onSelectSkill={setSelectedSkillId}
            onOpenUpgrade={openUpgradePreview}
            onOpenMigrate={openMigratePreview}
            onOpenRemoveSkill={openRemovePreview}
            onOpenRemoveExposure={openRemoveExposurePreview}
            onOpenRemoveSource={openRemoveSourcePreview}
          />
        )}

        {view === "discover" && (
          <DiscoverPage
            query={discoverQuery}
            mode={discoverMode}
            data={discoverData}
            loading={discoverLoading}
            onQueryChange={setDiscoverQuery}
            onModeChange={setDiscoverMode}
            onLoadDiscover={loadDiscover}
            onInstallTarget={(item) => {
              setInstallTarget(item);
              setInstallManager("npx-skills");
              setInstallScope("global");
            }}
          />
        )}

        {view === "primitives" && (
          <PrimitivesPage
            primitivesData={primitivesData}
            hooksData={hooksData}
            primitiveTab={primitiveTab}
            onPrimitiveTabChange={setPrimitiveTab}
            selectedPrimitive={selectedPrimitive}
            onSelectPrimitive={setSelectedPrimitive}
            harnessFilter={harnessFilter}
            profileFilter={profileFilter}
            onProfileFilterChange={setProfileFilter}
            profileList={profileList}
            onOpenPrimitiveAction={openPrimitiveActionPreview}
            onHookCleanupDone={handleHookCleanupDone}
          />
        )}

        {view === "sessions" && (
          <SessionsPage
            sessionsData={sessionsData}
            selectedSessionDetail={selectedSessionDetail}
            sessionDetailLoading={sessionDetailLoading}
            onSelectSessionDetail={setSelectedSessionDetail}
            onSetSessionDetailLoading={setSessionDetailLoading}
            onBanner={setBanner}
          />
        )}

        {view === "tokens" && data && (
          <UsagePage
            data={data}
            usageMetricsData={usageMetricsData}
            tokensTab={tokensTab}
            onTokensTabChange={setTokensTab}
            onUpgradeAuthor={(author) => void openUpgradePreview("author", author)}
            onRemoveAuthor={(author) => void openRemoveSourcePreview(author)}
          />
        )}

        {view === "projects" && data && <ProjectsPage data={data} />}

        {view === "sources" && data && <SourcesPage data={data} />}

        {view === "apm" && (
          <ApmView
            apmData={apmData}
            loading={apmLoading}
            onRefresh={() => refreshApm(true)}
            onRevealPath={async (targetPath) => {
              await daemonClient.revealPath(targetPath);
            }}
            onUpgradeApm={(dep?: ApmDependency) => {
              if (dep) {
                void openUpgradePreview("skill", dep.name);
              } else {
                void openUpgradePreview("all");
              }
            }}
          />
        )}

        {view === "cleanup" && data && (
          <CleanupPage
            cleanupCandidates={cleanupCandidates}
            cleanupDecisions={cleanupDecisions}
            setCleanupDecisions={setCleanupDecisions}
            cleanupPreview={cleanupPreview}
            cleanupQueue={cleanupQueue}
            cleanupExecuting={cleanupExecuting}
            setCleanupExecuting={setCleanupExecuting}
            onOpenPreviewModal={setPreviewModal}
            onSelectSkill={(id) => {
              setView("inventory");
              setSelectedSkillId(id);
            }}
          />
        )}

        <dialog
          ref={dialogRef}
          className="preview-dialog"
          aria-labelledby="preview-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewModal(null);
          }}
          onClose={(e) => {
            e.currentTarget.returnValue = "";
            setPreviewModal(null);
          }}
        >
          {previewModal && (
            <div className="dialog-body">
              <h2 id="preview-dialog-title" style={{ margin: 0 }}>
                {previewModal.removeContext ? "Confirm Remove: " : "Dry-Run Preview: "}
                {previewModal.preview.summary}
              </h2>
              {previewModal.removeContext && (
                <div
                  className="panel"
                  style={{ padding: 10, display: "grid", gap: 8, background: "var(--surface-2)" }}
                >
                  <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                    <span className="nav-group-label" style={{ padding: 0 }}>
                      Remove Scope
                    </span>
                    <FilterSelect
                      ariaLabel="Remove scope"
                      value={previewModal.removeContext.targetScope}
                      onValueChange={(v) => {
                        const targetScope = v as "all" | "global" | "project" | "selected-projects";
                        void updateRemoveContext({
                          ...previewModal.removeContext!,
                          targetScope,
                        });
                      }}
                      options={[
                        { value: "all", label: "Both (User / Global + All Projects)" },
                        ...(previewModal.removeContext.hasGlobal
                          ? [{ value: "global", label: "User / Global only" }]
                          : []),
                        ...(previewModal.removeContext.availableProjects.length > 0
                          ? [
                              { value: "project", label: "All Project instances only" },
                              { value: "selected-projects", label: "Select by project…" },
                            ]
                          : []),
                      ]}
                    />
                  </label>

                  {previewModal.removeContext.targetScope === "selected-projects" && (
                    <div style={{ display: "grid", gap: 4, fontSize: 12 }}>
                      <span className="nav-group-label" style={{ padding: 0 }}>
                        Projects ({previewModal.removeContext.selectedProjects.length}/
                        {previewModal.removeContext.availableProjects.length})
                      </span>
                      <div style={{ maxHeight: 150, overflowY: "auto", display: "grid", gap: 4 }}>
                        {previewModal.removeContext.availableProjects.map((proj) => {
                          const checked =
                            previewModal.removeContext!.selectedProjects.includes(proj);
                          return (
                            <label
                              key={proj}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                cursor: "pointer",
                                padding: "3px 6px",
                                borderRadius: 4,
                                background: "var(--bg)",
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const prev = previewModal.removeContext!.selectedProjects;
                                  const next = checked
                                    ? prev.filter((p) => p !== proj)
                                    : [...prev, proj];
                                  void updateRemoveContext({
                                    ...previewModal.removeContext!,
                                    selectedProjects: next,
                                  });
                                }}
                              />
                              <span className="mono" style={{ fontSize: 11 }}>
                                {proj}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {previewModal.preview.commands.length > 0 && (
                <div>
                  <div className="nav-group-label" style={{ padding: 0 }}>
                    Commands
                  </div>
                  <pre>
                    {previewModal.preview.commands
                      .map(
                        (c) =>
                          `$ ${c.command} ${c.args.join(" ")}${c.cwd ? ` (cwd: ${c.cwd})` : ""}`,
                      )
                      .join("\n")}
                  </pre>
                </div>
              )}
              {previewModal.preview.pathChanges.length > 0 && (
                <div>
                  <div className="nav-group-label" style={{ padding: 0 }}>
                    Path Changes
                  </div>
                  <pre>
                    {previewModal.preview.pathChanges
                      .map((p) => `[${p.operation}] ${p.path}${p.target ? ` -> ${p.target}` : ""}`)
                      .join("\n")}
                  </pre>
                </div>
              )}
              {previewModal.preview.warnings.length > 0 && (
                <div className="badge warn">{previewModal.preview.warnings.join(" ")}</div>
              )}
              <form method="dialog" className="dialog-actions">
                <button
                  type="submit"
                  value="cancel"
                  className="btn"
                  autoFocus
                  onClick={() => setPreviewModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={previewModal.removeContext ? "btn danger" : "btn primary"}
                  disabled={previewModal.preview.commands.length === 0}
                  onClick={() => {
                    const exec = previewModal.execute;
                    const activePreview = previewModal.preview;
                    const activeRemoveContext = previewModal.removeContext;
                    setPreviewModal(null);
                    void exec().then((res) => {
                      const msg = res.success
                        ? "Action executed successfully."
                        : `Failed: ${res.errors.join("; ")}`;
                      setBanner(msg);
                      setLiveAnnouncement(msg);
                      if (res.success) {
                        applyMutationToLocalState(activePreview, activeRemoveContext);
                      }
                    });
                  }}
                >
                  {previewModal.removeContext ? "Confirm Remove" : "Execute"}
                </button>
              </form>
            </div>
          )}
        </dialog>

        <dialog
          ref={installDialogRef}
          className="preview-dialog"
          aria-labelledby="install-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInstallTarget(null);
          }}
          onClose={(e) => {
            e.currentTarget.returnValue = "";
            setInstallTarget(null);
          }}
        >
          {installTarget && (
            <div className="dialog-body">
              <h2 id="install-dialog-title" style={{ margin: 0 }}>
                Install {installTarget.name}
              </h2>
              <div className="mono" style={{ color: "var(--muted)" }}>
                Source: {installTarget.source} · {installTarget.installs.toLocaleString()} installs
              </div>

              <div>
                <div className="nav-group-label" style={{ padding: 0 }}>
                  Package Manager
                </div>
                <div className="chip-group">
                  <button
                    type="button"
                    className={`btn ${installManager === "npx-skills" ? "active-chip" : ""}`}
                    aria-pressed={installManager === "npx-skills"}
                    onClick={() => setInstallManager("npx-skills")}
                  >
                    npx skills
                  </button>
                  <button
                    type="button"
                    className={`btn ${installManager === "apm" ? "active-chip" : ""}`}
                    aria-pressed={installManager === "apm"}
                    onClick={() => setInstallManager("apm")}
                  >
                    APM
                  </button>
                </div>
              </div>

              <div>
                <div className="nav-group-label" style={{ padding: 0 }}>
                  Install Scope
                </div>
                <div className="chip-group">
                  <button
                    type="button"
                    className={`btn ${installScope === "global" ? "active-chip" : ""}`}
                    aria-pressed={installScope === "global"}
                    onClick={() => setInstallScope("global")}
                  >
                    Global (User)
                  </button>
                  <button
                    type="button"
                    className={`btn ${installScope === "project" ? "active-chip" : ""}`}
                    aria-pressed={installScope === "project"}
                    onClick={() => setInstallScope("project")}
                  >
                    Project-Level
                  </button>
                </div>
              </div>

              {installScope === "project" && (
                <div>
                  <label
                    htmlFor={installProjectId}
                    className="nav-group-label"
                    style={{ padding: 0, display: "block" }}
                  >
                    Project Directory Path
                  </label>
                  <input
                    id={installProjectId}
                    type="text"
                    placeholder="/Users/jc/dev/..."
                    value={installProjectPath}
                    onChange={(e) => setInstallProjectPath(e.target.value)}
                    style={{ width: "100%" }}
                  />
                </div>
              )}

              {installPreview && (
                <div>
                  <div className="nav-group-label" style={{ padding: 0 }}>
                    Dry-Run Command Preview
                  </div>
                  <pre>
                    {installPreview.commands
                      .map(
                        (c) =>
                          `$ ${c.command} ${c.args.join(" ")}${c.cwd ? ` (cwd: ${c.cwd})` : ""}`,
                      )
                      .join("\n")}
                  </pre>
                  {installPreview.warnings.length > 0 && (
                    <div className="badge warn" style={{ marginTop: 6 }}>
                      {installPreview.warnings.join(" ")}
                    </div>
                  )}
                </div>
              )}

              <form method="dialog" className="dialog-actions">
                <button
                  type="submit"
                  value="cancel"
                  className="btn"
                  autoFocus
                  onClick={() => setInstallTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={installScope === "project" && !installProjectPath.trim()}
                  onClick={() => {
                    const target = installTarget;
                    const manager = installManager;
                    const scope = installScope;
                    const projectPath = installProjectPath.trim();
                    setInstallTarget(null);
                    setBanner(`Installing ${target.name} via ${manager} (${scope})...`);
                    void daemonClient
                      .executeInstall({
                        source: target.source,
                        skillName: target.skillId,
                        manager,
                        scope,
                        ...(scope === "project" && projectPath ? { projectPath } : {}),
                      })
                      .then((res) => {
                        const msg = res.success
                          ? `Installed ${target.name} via ${manager} (${scope}).`
                          : `Install failed: ${res.errors.join("; ")}`;
                        setBanner(msg);
                        setLiveAnnouncement(msg);
                        void load(true);
                      });
                  }}
                >
                  Install
                </button>
              </form>
            </div>
          )}
        </dialog>

        <ProfilesManagerModal
          open={profilesModalOpen}
          onOpenChange={setProfilesModalOpen}
          profiles={profilesData?.profiles ?? []}
          configured={profilesData?.configured ?? []}
          harnesses={data?.harnesses ?? []}
          onSaveProfiles={async (next) => {
            const res = await daemonClient.saveProfiles(next);
            setProfilesData({ profiles: res.profiles, configured: res.configured });
            setBanner(`Saved ${res.configured.length} custom harness profile(s).`);
            void load(true);
          }}
          onRevealPath={async (targetPath) => {
            await daemonClient.revealPath(targetPath);
          }}
        />

        <SettingsModal
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          theme={theme}
          onThemeChange={setTheme}
          onLoadConfig={() => daemonClient.getConfig()}
          onSaveConfig={async (patch) => {
            const res = await daemonClient.saveConfig(patch);
            void load(true);
            return res.config;
          }}
          onStatusMessage={(msg) => {
            setBanner(msg);
            setLiveAnnouncement(msg);
          }}
        />

        <NotificationsCenterDrawer
          open={notificationsOpen}
          onOpenChange={setNotificationsOpen}
          notifications={notificationsData}
          rescanning={rescanningNotifications}
          initialKindFilter={notificationsInitialKind}
          onRescan={async () => {
            setRescanningNotifications(true);
            try {
              const res = await daemonClient.rescanDaemon();
              setNotificationsData(res.notifications);
              await load(false);
              setBanner(
                `Rescan complete: ${res.skillsCount} skills · ${res.apmOutdatedCount} APM outdated · ${res.brokenHooksCount} broken hooks.`,
              );
            } finally {
              setRescanningNotifications(false);
            }
          }}
          onAcknowledge={async (req) => {
            const res = await daemonClient.ackNotifications(req);
            setNotificationsData(res.notifications);
          }}
          onInspectItem={(item: NotificationItem) => {
            if (item.kind === "broken-hook") {
              setPrimitiveTab("hook");
              setView("primitives");
              return;
            }
            if (item.kind === "outdated-apm") {
              setView("apm");
              return;
            }
            if (item.kind === "broken-symlink") {
              setView("cleanup");
              return;
            }
            setView("inventory");
            if (item.itemId) setSelectedSkillId(item.itemId);
          }}
          onUpgradeItem={(item: NotificationItem) => {
            setNotificationsOpen(false);
            if (item.kind === "outdated-apm") {
              void openUpgradePreview("all");
              return;
            }
            if (item.itemId) {
              void openUpgradePreview("skill", item.itemId);
            } else {
              void openUpgradePreview("all");
            }
          }}
        />
      </main>
    </div>
  );
}
