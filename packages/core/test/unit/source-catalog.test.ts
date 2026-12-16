import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ApmScanner } from "../../src/modules/apm/infrastructure/adapters/apm-scanner.adapter.js";
import { SourceCatalogService } from "../../src/modules/inventory/application/services/source-catalog.service.js";
import type { SourceCatalogPort } from "../../src/modules/inventory/domain/index.js";
import {
  parseApmListJson,
  parseGeminiExtensionsOutput,
  parseNpxSkillsJson,
} from "../../src/modules/inventory/infrastructure/adapters/native-cli.adapter.js";
import type { SkillRecord } from "../../src/shared/domain/index.js";
import { ConfigStore } from "../../src/shared/infrastructure/adapters/config-store.adapter.js";
import { parseApmOutdatedOutput } from "../../src/shared/infrastructure/parsers/apm-outdated.parser.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hc-catalog-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

function makeInstalledSkill(name: string, author: string, sourceRepo: string): SkillRecord {
  return {
    id: `${author}/${name}`,
    primitive: "skill",
    name,
    description: `${name} desc`,
    provenance: {
      author,
      sourceRepo,
      owningManager: "npx-skills",
      updateStatus: { updateAvailable: false },
    },
    tokens: { descriptionTokens: 10, frontmatterTokens: 12, bodyTokens: 30, fullTokens: 42 },
    exposures: [],
    projectPaths: [],
    projectCount: 0,
    hasDrift: false,
    hasBrokenLinks: false,
    metadata: { name, description: `${name} desc`, rawFrontmatter: {} },
  };
}

describe("SourceCatalogService", () => {
  it("groups installed, available, and deprecated skills by source", async () => {
    const port: SourceCatalogPort = {
      discoverCatalogs: async () => [
        {
          sourceId: "https://github.com/acme/skills",
          author: "acme",
          sourceRepo: "https://github.com/acme/skills",
          owningManager: "npx-skills",
          catalogComplete: true,
          skills: [
            { name: "alpha", pathInSource: "skills/alpha/SKILL.md" },
            { name: "beta", pathInSource: "skills/beta/SKILL.md", description: "Newer skill" },
            {
              name: "gamma",
              pathInSource: "skills/gamma/SKILL.md",
              deprecated: true,
              replacedBy: "beta",
            },
          ],
        },
      ],
    };

    const installed = [
      makeInstalledSkill("alpha", "acme", "https://github.com/acme/skills"),
      makeInstalledSkill("legacy", "acme", "https://github.com/acme/skills"),
    ];

    const service = new SourceCatalogService(port);
    const groups = await service.buildCatalog(installed, false);

    expect(groups).toHaveLength(1);
    const acme = groups[0]!;
    expect(acme.installedCount).toBe(1); // alpha
    expect(acme.availableCount).toBe(1); // beta
    expect(acme.deprecatedCount).toBe(2); // legacy (removed in latest) + gamma (marked deprecated)

    expect(acme.skills.find((s) => s.name === "alpha")?.lifecycle).toBe("installed");
    expect(acme.skills.find((s) => s.name === "beta")?.lifecycle).toBe("available");
    expect(acme.skills.find((s) => s.name === "legacy")?.lifecycle).toBe("deprecated");
    expect(acme.skills.find((s) => s.name === "gamma")?.replacedBy).toBe("beta");
  });

  it("parses wrapped apm outdated tables and APM/npx/Gemini CLI payloads", () => {
    const table = `
                               Dependency Status
+------------------------------------------------------------------------------+
| Package             | Current   | Latest             | Status   | Source     |
|---------------------+-----------+--------------------+----------+------------|
| gitlab.com/konfio/o | (default) | 1dc4bdc4           | outdated | git branch |
| rganization/shared/ |           |                    |          |            |
| ai/kanon/plugins/ka |           |                    |          |            |
| non                 |           |                    |          |            |
| microsoft/apm/packa | f0509d75  | v0.42.0 (f91af172) | outdated | git tags   |
| ges/apm-guide/.apm/ |           |                    |          |            |
| skills/apm-usage    |           |                    |          |            |
| vercel-labs/agent-s | 1a2c79d4  | -                  | unknown  | git tags   |
| kills/skills/react  |           |                    |          |            |
+------------------------------------------------------------------------------+
`;
    const outdated = parseApmOutdatedOutput(table, "user", "/Users/jc/.apm");
    expect(outdated).toHaveLength(3);
    expect(outdated[0]).toMatchObject({
      packageSpec: "gitlab.com/konfio/organization/shared/ai/kanon/plugins/kanon",
      status: "outdated",
      latest: "1dc4bdc4",
    });
    expect(outdated[1]).toMatchObject({
      packageSpec: "microsoft/apm/packages/apm-guide/.apm/skills/apm-usage",
      status: "outdated",
      latest: "v0.42.0 (f91af172)",
    });

    const apmJson = JSON.stringify({
      schema_version: 1,
      items: [
        {
          kind: "skill",
          name: "untracked-one",
          scope: "user",
          source: { layer: "unrecorded" },
          locations: [{ origin: "unknown", package: null }],
        },
        {
          kind: "skill",
          name: "apm-usage",
          scope: "user",
          source: {
            layer: "apm-user",
            package: "microsoft/apm/packages/apm-guide/.apm/skills/apm-usage",
            locked: { version: "0.32.0", commit: "f0509d75" },
          },
          locations: [{ path: "/Users/jc/.agents/skills/apm-usage", origin: "apm-lock-record" }],
        },
      ],
    });
    const outdatedMap = new Map(outdated.map((o) => [o.packageSpec.toLowerCase(), o]));
    const apmEntries = parseApmListJson(apmJson, "global", outdatedMap);
    expect(apmEntries).toHaveLength(1);
    expect(apmEntries[0]).toMatchObject({
      name: "apm-usage",
      owningManager: "apm",
      updateAvailable: true,
      latestVersion: "v0.42.0 (f91af172)",
    });

    const npxEntries = parseNpxSkillsJson(
      JSON.stringify([{ name: "shadcn", source: "shadcn/ui" }]),
      "project",
    );
    expect(npxEntries[0]).toMatchObject({
      name: "shadcn",
      owningManager: "npx-skills",
      scope: "project",
    });

    const geminiEntries = parseGeminiExtensionsOutput(
      JSON.stringify([{ id: "g-ext", name: "gemini-ext", version: "1.0.0" }]),
    );
    expect(geminiEntries[0]).toMatchObject({
      name: "gemini-ext",
      owningManager: "gemini-extension",
      harnessId: "gemini",
    });
  });

  it("recursively scans user and project apm.yml/yaml manifests and persists ConfigStore profiles", async () => {
    const root = await makeTempDir();
    const home = path.join(root, "home");
    const ws = path.join(root, "workspace");
    const proj = path.join(ws, "group", "service-a");

    await fs.mkdir(path.join(home, ".apm"), { recursive: true });
    await fs.mkdir(proj, { recursive: true });

    await fs.writeFile(
      path.join(home, ".apm", "apm.yml"),
      `name: user-apm\nversion: 1.0.0\ndependencies:\n  apm:\n    - microsoft/apm/packages/apm-guide/.apm/skills/apm-usage#f0509d75\n  mcp:\n    - name: fnox\n      transport: stdio\n      command: fnox\n      args: ["mcp"]\n`,
      "utf8",
    );
    await fs.writeFile(
      path.join(home, ".apm", "apm.lock.yaml"),
      `lockfile_version: '4'\ndependencies:\n  - repo_url: microsoft/apm\n    name: apm-usage\n    host: github.com\n    resolved_commit: f0509d75\n    version: 0.32.0\n    virtual_path: packages/apm-guide/.apm/skills/apm-usage\n    deployed_files:\n      - .claude/skills/apm-usage\n`,
      "utf8",
    );

    await fs.writeFile(
      path.join(proj, "apm.yaml"),
      `name: service-a\ndependencies:\n  apm:\n    - git: git@gitlab.com:konfio/ai/kanon.git\n      path: plugins/backend\n`,
      "utf8",
    );

    const scanner = new ApmScanner();
    const snap = await scanner.scan({
      homeOverride: home,
      workspaceRoots: [ws],
      maxDepth: 4,
      checkOutdated: false,
    });

    expect(snap.totalManifests).toBe(2);
    expect(snap.totalDependencies).toBe(2);
    const userM = snap.manifests.find((m) => m.scope === "user");
    const projM = snap.manifests.find((m) => m.scope === "project");
    expect(userM?.hasLockfile).toBe(true);
    expect(userM?.mcpDependencies[0]?.name).toBe("fnox");
    expect(userM?.dependencies[0]?.currentVersion).toBe("0.32.0");
    expect(projM?.dependencies[0]?.name).toBe("backend");
    expect(projM?.dependencies[0]?.source).toBe("gitlab.com/konfio/ai/kanon/plugins/backend");

    const cfgStore = new ConfigStore(path.join(root, "config.json"));
    await cfgStore.saveConfig({
      workspaceRoots: [ws],
      customHarnesses: [],
      profiles: [{ harnessId: "claude", name: "konfio", path: path.join(home, ".claude-konfio") }],
      maxScanDepth: 4,
      checkRemoteUpdates: false,
      daemonScanIntervalMinutes: 15,
    });
    const loaded = await cfgStore.loadConfig();
    expect(loaded.profiles).toHaveLength(1);
    expect(loaded.profiles?.[0]?.name).toBe("konfio");
    expect(loaded.daemonScanIntervalMinutes).toBe(15);
  });
});
