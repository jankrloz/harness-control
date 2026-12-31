#!/usr/bin/env node
import { serve } from "@hono/node-server";
import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServerRuntime, SERVER_VERSION } from "./app.js";

export const DEFAULT_DAEMON_PORT = 4318;
export const DEFAULT_DAEMON_HOST = "127.0.0.1";

function daemonStatePath(): string {
  const xdg = process.env["XDG_CONFIG_HOME"] || path.join(os.homedir(), ".config");
  return path.join(xdg, "harness-control", "daemon.json");
}

function isDesktopNotificationsEnabled(): boolean {
  const raw = process.env["HARNESS_CONTROL_DESKTOP_NOTIFICATIONS"];
  if (!raw) return true;
  return raw !== "0" && raw.toLowerCase() !== "false";
}

export async function startDaemon(
  port = Number(process.env["HARNESS_CONTROL_PORT"] ?? DEFAULT_DAEMON_PORT),
): Promise<void> {
  const runtime = createServerRuntime({
    enableScheduler: true,
    enableDesktopNotifications: isDesktopNotificationsEnabled(),
  });
  const stateFile = daemonStatePath();

  const server = serve(
    { fetch: runtime.app.fetch, hostname: DEFAULT_DAEMON_HOST, port },
    async (info) => {
      await fs.mkdir(path.dirname(stateFile), { recursive: true });
      await fs.writeFile(
        stateFile,
        JSON.stringify(
          {
            pid: process.pid,
            host: DEFAULT_DAEMON_HOST,
            port: info.port,
            version: SERVER_VERSION,
            startedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        "utf8",
      );
      console.log(
        `harness-controld v${SERVER_VERSION} listening on http://${DEFAULT_DAEMON_HOST}:${info.port}`,
      );
      runtime.startScheduler();
      void runtime
        .rescan({ emitDesktopNotification: true, includeUsageMetrics: false })
        .catch(() => {
          // Initial warmup scan errors are non-fatal
        });
    },
  );

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    runtime.stopScheduler();
    try {
      const raw = await fs.readFile(stateFile, "utf8");
      const parsed = JSON.parse(raw) as { pid?: number };
      if (parsed.pid === process.pid) {
        await fs.unlink(stateFile);
      }
    } catch {
      // Ignore missing or unreadable state file on shutdown
    }
    const forceExitTimer = setTimeout(() => process.exit(0), 1500);
    forceExitTimer.unref();
    server.close(() => process.exit(0));
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(
        `Port ${port} is already in use (another harness-controld may be running). Run 'task daemon:stop' first or set HARNESS_CONTROL_PORT.`,
      );
      process.exit(1);
    }
    throw err;
  });
}

function isMainModule(): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  try {
    return fileURLToPath(import.meta.url) === realpathSync(arg);
  } catch {
    return import.meta.url === `file://${arg}`;
  }
}

if (isMainModule()) {
  void startDaemon();
}
