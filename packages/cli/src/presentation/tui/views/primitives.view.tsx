import type { ApmSnapshot, PrimitiveEntry, PrimitivesSnapshot } from "@harness-control/core";
import type { PrimitiveTabKind } from "../tui.types.js";

export interface PrimitivesViewProps {
  readonly primitives: PrimitivesSnapshot | null;
  readonly primitiveKind: PrimitiveTabKind;
  readonly clampedPrimitiveIdx: number;
  readonly pageSize: number;
  readonly hookEntries: readonly PrimitiveEntry[];
  readonly selectedHook: PrimitiveEntry | undefined;
  readonly brokenHooksCount: number;
  readonly apmData: ApmSnapshot | null;
  readonly apmOutdatedCount: number;
  readonly profilesCount: number;
}

function windowOffset(total: number, activeIdx: number, size: number): number {
  return Math.max(0, Math.min(activeIdx - Math.floor(size / 2), Math.max(0, total - size)));
}

function renderApmTab(apmData: ApmSnapshot | null, clampedPrimitiveIdx: number, pageSize: number) {
  const manifests = apmData?.manifests ?? [];
  if (manifests.length === 0) {
    return <text dim> No apm.yml / apm.yaml manifests discovered.</text>;
  }
  const pWin = windowOffset(manifests.length, clampedPrimitiveIdx, pageSize);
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
}

function renderHookTab(
  hookEntries: readonly PrimitiveEntry[],
  clampedPrimitiveIdx: number,
  pageSize: number,
) {
  if (hookEntries.length === 0) {
    return <text dim> No hook entries found.</text>;
  }
  const hookPage = Math.max(4, pageSize - 7);
  const hWin = windowOffset(hookEntries.length, clampedPrimitiveIdx, hookPage);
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
        color={isActive ? "cyan" : isBroken ? "red" : entry.hasDrift ? "yellow" : "white"}
      >
        {`${isActive ? ">" : " "} [${toolGroup}] ${eventName} ${harnessProf} mgr:${entry.owningManager.slice(0, 10).padEnd(10)} ${isBroken ? "[BROKEN TARGET]" : "[ok]           "}`}
      </text>
    );
  });
}

function renderGenericTab(
  primitives: PrimitivesSnapshot,
  primitiveKind: Exclude<PrimitiveTabKind, "apm" | "hook">,
  clampedPrimitiveIdx: number,
  pageSize: number,
) {
  const list =
    primitiveKind === "mcp"
      ? primitives.mcpServers.map((m) => ({
          id: `${m.name}:${m.transport}`,
          name: m.name,
          harness: m.harnesses.join(","),
          manager: m.owningManager,
          scope: m.scope,
          hasDrift: m.hasDrift,
          tokens: m.estimatedTokens,
        }))
      : (primitiveKind === "command"
          ? primitives.commands
          : primitiveKind === "lsp"
            ? primitives.lsps
            : primitives.prompts
        ).map((entry) => ({
          id: entry.id,
          name: entry.name,
          harness: entry.harnessId,
          manager: entry.owningManager,
          scope: entry.scope,
          hasDrift: entry.hasDrift,
          tokens: entry.estimatedTokens,
        }));

  if (list.length === 0) {
    return <text dim> No {primitiveKind} entries found.</text>;
  }
  const pWin = windowOffset(list.length, clampedPrimitiveIdx, pageSize);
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
}

export function PrimitivesView({
  primitives,
  primitiveKind,
  clampedPrimitiveIdx,
  pageSize,
  hookEntries,
  selectedHook,
  brokenHooksCount,
  apmData,
  apmOutdatedCount,
  profilesCount,
}: PrimitivesViewProps) {
  return (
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
          renderApmTab(apmData, clampedPrimitiveIdx, pageSize)
        ) : primitiveKind === "hook" ? (
          renderHookTab(hookEntries, clampedPrimitiveIdx, pageSize)
        ) : (
          renderGenericTab(primitives!, primitiveKind, clampedPrimitiveIdx, pageSize)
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
  );
}
