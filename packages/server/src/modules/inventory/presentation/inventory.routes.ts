import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import type { Hono } from "hono";
import { computeGlobalTelemetry, parseSkillMd } from "@harness-control/core";
import type { DiscoverSkillEntry } from "../../../shared/infrastructure/daemon-client.js";
import type { ServerRuntimeContext } from "../../../shared/infrastructure/server-runtime.js";

const execFileAsync = promisify(execFile);

export function registerInventoryRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/inventory", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { snapshot, harnesses, sources } = await ctx.ensureSnapshot(refresh);
    const telemetry = computeGlobalTelemetry(snapshot.skills);
    return c.json({ snapshot, telemetry, harnesses, sources });
  });

  app.post("/api/inventory/scan", async (c) => {
    const { snapshot, harnesses, sources } = await ctx.ensureSnapshot(true);
    const telemetry = computeGlobalTelemetry(snapshot.skills);
    return c.json({ snapshot, telemetry, harnesses, sources });
  });

  app.get("/api/sources", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const { sources } = await ctx.ensureSnapshot(refresh);
    return c.json(sources);
  });

  app.get("/api/skills/content", async (c) => {
    const skillId = c.req.query("skillId");
    if (!skillId) {
      return c.json({ error: "Missing skillId" }, 400);
    }
    const { snapshot } = await ctx.ensureSnapshot(false);
    const skill = snapshot.skills.find((s) => s.id === skillId);
    if (!skill) {
      return c.json({ error: "Skill not found" }, 404);
    }
    const exposure = skill.exposures.find((e) => e.linkType !== "symlink-broken");
    if (!exposure) {
      return c.json({ error: "No readable SKILL.md exposure found" }, 404);
    }
    try {
      const rawContent = await fs.readFile(exposure.skillFilePath, "utf8");
      const parsed = parseSkillMd(rawContent, skill.name);
      const ghMatch = skill.provenance.sourceRepo?.match(
        /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/,
      );
      const skillsShUrl = ghMatch?.[1]
        ? `https://skills.sh/${ghMatch[1]}/${encodeURIComponent(skill.name)}`
        : `https://skills.sh/?q=${encodeURIComponent(skill.name)}`;
      return c.json({
        skillId: skill.id,
        skillFilePath: exposure.skillFilePath,
        rawContent,
        frontmatterRaw: parsed.frontmatterRaw,
        bodyRaw: parsed.bodyRaw,
        skillsShUrl,
      });
    } catch {
      return c.json({ error: "Failed to read SKILL.md" }, 500);
    }
  });

  app.get("/api/discover", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    const mode = c.req.query("mode") === "trending" ? "trending" : "search";
    const searchQuery = q.length >= 2 ? q : "agent";

    const { snapshot } = await ctx.ensureSnapshot(false);
    const installedNames = new Set(snapshot.skills.map((s) => s.name.toLowerCase()));

    try {
      const url = `https://skills.sh/api/search?q=${encodeURIComponent(searchQuery)}&limit=36`;
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "harness-control" },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          skills?: Array<{
            id: string;
            source: string;
            skillId: string;
            name: string;
            installs?: number;
          }>;
        };
        const raw = json.skills ?? [];
        const sorted =
          mode === "trending"
            ? [...raw].sort((a, b) => (b.installs ?? 0) - (a.installs ?? 0))
            : raw;
        return c.json({
          query: q,
          mode,
          provider: "skills.sh",
          skills: sorted.map((item) => ({
            id: item.id,
            source: item.source,
            skillId: item.skillId,
            name: item.name,
            installs: item.installs ?? 0,
            skillsShUrl: `https://skills.sh/${item.source}/${encodeURIComponent(item.skillId)}`,
            isInstalled: installedNames.has(item.name.toLowerCase()),
          })),
        });
      }
    } catch {
      // Fallback to npx skills find below
    }

    try {
      const { stdout } = await execFileAsync(
        "npx",
        ["--no-install", "skills", "find", searchQuery],
        { timeout: 8000 },
      );
      const parsed: DiscoverSkillEntry[] = [];
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        const m = line.match(/^([^/\s]+\/[^@\s]+)@([^\s]+)\s+([\d.]+[KM]?)\s+installs/i);
        if (m?.[1] && m[2]) {
          parsed.push({
            id: `${m[1]}/${m[2]}`,
            source: m[1],
            skillId: m[2],
            name: m[2],
            installs: 0,
            skillsShUrl: `https://skills.sh/${m[1]}/${encodeURIComponent(m[2])}`,
            isInstalled: installedNames.has(m[2].toLowerCase()),
          });
        }
      }
      return c.json({ query: q, mode, provider: "npx-skills", skills: parsed });
    } catch {
      return c.json({ query: q, mode, provider: "offline", skills: [] });
    }
  });
}
