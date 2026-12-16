import type { DaemonStatus, InventoryResponse } from "@harness-control/server";

export interface OverviewViewProps {
  readonly data: InventoryResponse;
  readonly daemonStatus: DaemonStatus | null;
  readonly brokenCount: number;
  readonly driftCount: number;
  readonly brokenHooksCount: number;
  readonly apmOutdatedCount: number;
  readonly totalOutdatedCount: number;
  readonly unreadAlerts: number;
  readonly profilesCount: number;
  readonly apmManifestsCount: number;
  readonly hookEntriesCount: number;
  readonly maxHarnessDesc: number;
  readonly maxAuthorFull: number;
}

export function OverviewView({
  data,
  daemonStatus,
  brokenCount,
  driftCount,
  brokenHooksCount,
  apmOutdatedCount,
  totalOutdatedCount,
  unreadAlerts,
  profilesCount,
  apmManifestsCount,
  hookEntriesCount,
  maxHarnessDesc,
  maxAuthorFull,
}: OverviewViewProps) {
  return (
    <box flexDirection="column" flexGrow={1} width="100%" gap={1}>
      <row gap={1} height={5} width="100%">
        <box border="round" borderColor="cyan" flexGrow={1} height={5} flexDirection="column">
          <text bold color="cyan">
            {" "}
            Unique Skills
          </text>
          <text bold> {data.telemetry.totalUniqueSkills}</text>
          <text dim> {data.snapshot.harnessesScanned.length} harnesses</text>
        </box>
        <box border="round" borderColor="blue" flexGrow={1} height={5} flexDirection="column">
          <text bold color="blue">
            {" "}
            Always-On Desc
          </text>
          <text bold> {data.telemetry.totalTokens.descriptionTokens.toLocaleString()}t</text>
          <text dim> prompt overhead</text>
        </box>
        <box border="round" borderColor="magenta" flexGrow={1} height={5} flexDirection="column">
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
        <box border="round" borderColor="cyan" flexGrow={1} height="100%" flexDirection="column">
          <text bold color="cyan">
            {" "}
            Top Harnesses (Desc Tokens)
          </text>
          {data.telemetry.byHarness.slice(0, 6).map((h) => {
            const ratio = Math.min(1, Math.max(0, h.tokens.descriptionTokens / maxHarnessDesc));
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

        <box border="round" borderColor="blue" flexGrow={1} height="100%" flexDirection="column">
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

      <box border="round" borderColor="green" height={6} width="100%" flexDirection="column">
        <text bold color="green">
          {" "}
          Core Daemon, Profiles, APM & Alerts
        </text>
        <text color="green">
          {` Daemon: ${daemonStatus ? `ONLINE http://${daemonStatus.host}:${daemonStatus.port} | PID ${daemonStatus.pid} | Last scan: ${daemonStatus.lastScanAt ?? "pending"}` : "OFFLINE"}`}
        </text>
        <text color={totalOutdatedCount + brokenHooksCount > 0 ? "yellow" : "cyan"}>
          {` Profiles: ${profilesCount} | APM: ${apmManifestsCount} manifests (${apmOutdatedCount} outdated) | Hooks: ${hookEntriesCount} (${brokenHooksCount} broken) | Alerts: ${unreadAlerts} unread`}
        </text>
        <text dim>
          {" "}
          Navigate: [1] Overview [2] Sessions [3] Tokens [4] Skills [5] Primitives [6] Cleanup [7]
          Projects [8] Sources [9] Daemon | [N] Ack Alerts
        </text>
      </box>
    </box>
  );
}
