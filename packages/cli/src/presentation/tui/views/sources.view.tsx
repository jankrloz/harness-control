import type { ApmSnapshot } from "@harness-control/core";
import type { InventoryResponse } from "@harness-control/server";

export interface SourcesViewProps {
  readonly sources: InventoryResponse["sources"];
  readonly apmData: ApmSnapshot | null;
  readonly apmOutdatedCount: number;
}

export function SourcesView({ sources, apmData, apmOutdatedCount }: SourcesViewProps) {
  return (
    <row gap={1} flexGrow={1} width="100%">
      <box border="round" borderColor="magenta" flexGrow={1} height="100%" flexDirection="column">
        <text bold color="magenta">
          {" "}
          Source Catalogs (Installed / Available / Deprecated)
        </text>
        {sources.slice(0, 14).map((src) => (
          <text key={src.sourceId} color="white">
            {` ${(src.marketplaceName ?? src.sourceRepo ?? src.author).slice(0, 28).padEnd(29)} [${src.owningManager.padEnd(11)}] i:${String(src.installedCount).padStart(2)} a:${String(src.availableCount).padStart(2)} d:${String(src.deprecatedCount).padStart(2)}`}
          </text>
        ))}
      </box>
      <box border="round" borderColor="cyan" flexGrow={1} height="100%" flexDirection="column">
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
  );
}
