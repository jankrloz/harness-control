import type { DaemonStatus, ProfilesResponse } from "@harness-control/server";
import type { LaunchAgentStatus } from "../../../shared/launch-agent.adapter.js";

export interface DaemonViewProps {
  readonly daemonStatus: DaemonStatus | null;
  readonly launchAgent: LaunchAgentStatus;
  readonly profilesData: ProfilesResponse | null;
}

export function DaemonView({ daemonStatus, launchAgent, profilesData }: DaemonViewProps) {
  return (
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
  );
}
