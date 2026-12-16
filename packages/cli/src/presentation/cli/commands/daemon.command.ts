import { spawn } from "node:child_process";
import fs from "node:fs";
import { startDaemon } from "@harness-control/server";
import type { Command } from "commander";
import {
  connectOrStartDaemon,
  getDaemonLogs,
  getDaemonStatus,
  restartDaemon,
  stopDaemon,
} from "../../../shared/daemon-bridge.js";
import {
  getLaunchAgentStatus,
  installLaunchAgent,
  uninstallLaunchAgent,
} from "../../../shared/launch-agent.adapter.js";

export function registerDaemonCommands(program: Command): void {
  program
    .command("serve")
    .description("Run the local harness-control daemon in the foreground")
    .option("-p, --port <port>", "Port to listen on", "4318")
    .action(async (opts: { port: string }) => {
      await startDaemon(Number(opts.port));
    });

  const daemonCmd = program
    .command("daemon")
    .description("Control the background harness-control daemon");

  daemonCmd
    .command("start")
    .description("Start the background daemon if not already running")
    .option("-f, --foreground", "Run in the foreground instead of detaching")
    .option("-p, --port <port>", "Port to listen on (foreground only)", "4318")
    .action(async (opts: { foreground?: boolean; port: string }) => {
      if (opts.foreground) {
        await startDaemon(Number(opts.port));
        return;
      }
      const existing = await getDaemonStatus();
      if (existing) {
        console.log(`Daemon already running (pid ${existing.pid}, port ${existing.port}).`);
        return;
      }
      const client = await connectOrStartDaemon();
      const st = await client.getStatus();
      console.log(
        st
          ? `Started harness-controld (pid ${st.pid}, port ${st.port}).`
          : "Started harness-controld.",
      );
    });

  daemonCmd
    .command("stop")
    .description("Gracefully stop the background daemon (SIGTERM)")
    .action(async () => {
      const { stoppedPids } = await stopDaemon(false);
      if (stoppedPids.length === 0) {
        console.log("Daemon is not running.");
        return;
      }
      console.log(`Stopped harness-controld (pid ${stoppedPids.join(", ")}).`);
    });

  daemonCmd
    .command("kill")
    .description("Force-kill the background daemon (SIGKILL)")
    .action(async () => {
      const { stoppedPids } = await stopDaemon(true);
      if (stoppedPids.length === 0) {
        console.log("Daemon is not running.");
        return;
      }
      console.log(`Killed harness-controld (pid ${stoppedPids.join(", ")}).`);
    });

  daemonCmd
    .command("restart")
    .description("Restart the background daemon")
    .action(async () => {
      const st = await restartDaemon();
      if (st) {
        console.log(`Restarted harness-controld (pid ${st.pid}, port ${st.port}).`);
      } else {
        console.log("Restarted harness-controld.");
      }
    });

  daemonCmd
    .command("status")
    .description("Check background daemon and LaunchAgent status")
    .option("--json", "Output JSON")
    .action(async (opts: { json?: boolean }) => {
      const [st, agent] = await Promise.all([
        getDaemonStatus(),
        Promise.resolve(getLaunchAgentStatus()),
      ]);
      if (opts.json) {
        console.log(JSON.stringify({ daemon: st, launchAgent: agent }, null, 2));
        if (!st) process.exitCode = 1;
        return;
      }
      if (!st) {
        console.log("Daemon: OFFLINE");
        process.exitCode = 1;
      } else {
        console.log(`Daemon: ONLINE (pid ${st.pid}, port ${st.port}, uptime ${st.uptimeSeconds}s)`);
      }
      if (agent.supported) {
        const agentState = agent.installed
          ? agent.loaded
            ? `installed & loaded${agent.pid ? ` (pid ${agent.pid})` : ""}`
            : "installed (not loaded)"
          : "not installed";
        console.log(`LaunchAgent: ${agentState} [${agent.plistPath}]`);
        console.log(`Logs: ${agent.logPath}`);
      } else {
        console.log("LaunchAgent: unsupported on this OS");
      }
    });

  daemonCmd
    .command("install")
    .description("Install and load macOS LaunchAgent for the background daemon")
    .action(async () => {
      const res = await installLaunchAgent();
      console.log(`Installed LaunchAgent: ${res.plistPath}`);
      console.log(`Logs: ${res.logPath} (stderr: ${res.errLogPath})`);
      console.log(
        `Status: ${res.status.loaded ? "loaded" : "not loaded"}${res.status.pid ? ` (pid ${res.status.pid})` : ""} | Daemon: ${res.daemonOnline ? "ONLINE" : "STARTING"}`,
      );
    });

  daemonCmd
    .command("uninstall")
    .description("Unload and remove the macOS LaunchAgent for the background daemon")
    .action(async () => {
      const res = await uninstallLaunchAgent();
      console.log(
        res.removed
          ? `Uninstalled LaunchAgent: ${res.plistPath}`
          : `LaunchAgent plist was not present (${res.plistPath}); ensured daemon is stopped.`,
      );
    });

  daemonCmd
    .command("logs")
    .description("Show or follow background daemon logs")
    .option("-n, --lines <n>", "Number of lines to display", "80")
    .option("-f, --follow", "Stream log output continuously")
    .action(async (opts: { lines: string; follow?: boolean }) => {
      const lineCount = Math.max(1, Number(opts.lines) || 80);
      const tail = getDaemonLogs(lineCount);
      if (opts.follow) {
        const targets = [tail.logPath, tail.errLogPath].filter((p) => fs.existsSync(p));
        if (targets.length === 0) {
          console.log(`No daemon log files yet at ${tail.logPath}`);
          return;
        }
        await new Promise<void>((resolve, reject) => {
          const child = spawn("tail", ["-n", String(lineCount), "-f", ...targets], {
            stdio: "inherit",
          });
          child.on("exit", () => resolve());
          child.on("error", reject);
        });
        return;
      }
      if (tail.lines.length === 0 && tail.errLines.length === 0) {
        console.log(`No daemon logs yet (${tail.logPath}).`);
        return;
      }
      if (tail.lines.length > 0) {
        console.log(`==> ${tail.logPath} <==`);
        for (const line of tail.lines) console.log(line);
      }
      if (tail.errLines.length > 0) {
        console.log(`==> ${tail.errLogPath} <==`);
        for (const line of tail.errLines) console.log(line);
      }
    });
}
