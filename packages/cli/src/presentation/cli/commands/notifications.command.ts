import type { Command } from "commander";
import { connectOrStartDaemon } from "../../../shared/daemon-bridge.js";

export function registerNotificationsCommands(program: Command): void {
  program
    .command("outdated")
    .description(
      "Inspect outdated skills, outdated APM packages, broken hooks, and broken symlinks",
    )
    .option("--refresh", "Force a fresh scan")
    .option("--ack", "Acknowledge all current notifications")
    .option("--json", "Output JSON")
    .action(async (opts: { refresh?: boolean; ack?: boolean; json?: boolean }) => {
      const client = await connectOrStartDaemon();
      const res = await client.getOutdated(Boolean(opts.refresh));
      const notifications = opts.ack
        ? (await client.ackNotifications({ all: true })).notifications
        : res.notifications;

      if (opts.json) {
        console.log(JSON.stringify({ ...res, notifications }, null, 2));
        return;
      }

      console.log(
        `Outdated & Health: ${res.totalOutdated} issue(s) | skills=${res.skills.length} apm=${res.apm.length} brokenHooks=${res.brokenHooks.length} brokenSymlinks=${res.brokenSymlinks.length} | unreadNotifications=${notifications.unreadCount}`,
      );
      if (res.skills.length > 0) {
        console.log("\nOutdated Skills:");
        for (const s of res.skills) {
          const cur =
            s.provenance.updateStatus.currentVersion ??
            s.provenance.updateStatus.currentCommit ??
            "-";
          const lat =
            s.provenance.updateStatus.latestVersion ??
            s.provenance.updateStatus.latestCommit ??
            "latest";
          console.log(`  - ${s.name.padEnd(28)} [${s.provenance.owningManager}] ${cur} -> ${lat}`);
        }
      }
      if (res.apm.length > 0) {
        console.log("\nOutdated APM Dependencies:");
        for (const d of res.apm) {
          const cur = d.currentVersion ?? d.currentCommit ?? "-";
          const lat = d.latestVersion ?? d.latestCommit ?? "latest";
          console.log(`  - ${d.name.padEnd(28)} [${d.scope}] ${cur} -> ${lat} (${d.manifestPath})`);
        }
      }
      if (res.brokenHooks.length > 0) {
        console.log("\nBroken Hooks:");
        for (const h of res.brokenHooks) {
          console.log(
            `  - ${h.id} [${h.harnessId}:${h.profile ?? h.hook?.profile ?? "default"}] missing ${h.hook?.targetPath ?? h.path}`,
          );
        }
      }
      if (res.brokenSymlinks.length > 0) {
        console.log("\nBroken Skill Symlinks:");
        for (const s of res.brokenSymlinks) {
          console.log(`  - ${s.name} (${s.id})`);
        }
      }
    });

  program
    .command("notifications")
    .description("List or acknowledge outdated skill, APM, and broken hook notifications")
    .option("--refresh", "Force a fresh scan")
    .option("--ack", "Acknowledge unread notifications")
    .option("--id <notificationId>", "Acknowledge a single notification ID (with --ack)")
    .option("--json", "Output JSON")
    .action(async (opts: { refresh?: boolean; ack?: boolean; id?: string; json?: boolean }) => {
      const client = await connectOrStartDaemon();
      const notif = opts.ack
        ? (await client.ackNotifications(opts.id ? { ids: [opts.id] } : { all: true }))
            .notifications
        : await client.getNotifications(Boolean(opts.refresh));

      if (opts.json) {
        console.log(JSON.stringify(notif, null, 2));
        return;
      }

      console.log(
        `Notifications: ${notif.totalCount} total (${notif.unreadCount} unread) | skills=${notif.outdatedSkillsCount} apm=${notif.outdatedApmCount} hooks=${notif.brokenHooksCount} symlinks=${notif.brokenSymlinksCount}`,
      );
      if (notif.items.length === 0) {
        console.log("No active notifications.");
        return;
      }
      for (const item of notif.items) {
        const flag = item.acknowledged ? "ACK" : "NEW";
        console.log(
          `  [${flag}] [${item.severity.toUpperCase()}] (${item.kind}) ${item.title} — ${item.message} (${item.id})`,
        );
      }
    });
}
