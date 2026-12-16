import type { Hono } from "hono";
import type { ApmScope, ApmSnapshot } from "@harness-control/core";
import type { ServerRuntimeContext } from "../../../shared/infrastructure/server-runtime.js";

function filterApmSnapshot(
  snapshot: ApmSnapshot,
  scope?: ApmScope,
  onlyOutdated = false,
): ApmSnapshot {
  if (!scope && !onlyOutdated) return snapshot;

  const filteredManifests = snapshot.manifests
    .filter((m) => (!scope ? true : m.scope === scope))
    .map((m) => {
      if (!onlyOutdated) return m;
      const deps = m.dependencies.filter((d) => d.updateAvailable || d.status === "outdated");
      return {
        ...m,
        dependencies: deps,
        outdatedCount: deps.length,
        totalDependencies: deps.length,
      };
    })
    .filter((m) => (!onlyOutdated ? true : m.dependencies.length > 0));

  let totalDependencies = 0;
  let outdatedCount = 0;
  for (const m of filteredManifests) {
    totalDependencies += m.dependencies.length;
    outdatedCount += m.dependencies.filter(
      (d) => d.updateAvailable || d.status === "outdated",
    ).length;
  }

  return {
    ...snapshot,
    manifests: filteredManifests,
    totalManifests: filteredManifests.length,
    totalDependencies,
    outdatedCount,
  };
}

export function registerApmRoutes(app: Hono, ctx: ServerRuntimeContext): void {
  app.get("/api/apm", async (c) => {
    const refresh = c.req.query("refresh") === "true";
    const scopeParam = c.req.query("scope");
    const scope: ApmScope | undefined =
      scopeParam === "user" || scopeParam === "project" ? scopeParam : undefined;
    const onlyOutdated = c.req.query("outdated") === "true";
    const apm = await ctx.ensureApm(refresh);
    return c.json(filterApmSnapshot(apm, scope, onlyOutdated));
  });
}
