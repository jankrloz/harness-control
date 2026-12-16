import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as serverExports from "../../src/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(HERE, "../..");
const SRC_ROOT = path.join(SERVER_ROOT, "src");

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractImportSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let match: RegExpExecArray | null = regex.exec(source);
  while (match !== null) {
    if (match[1]) specs.push(match[1]);
    match = regex.exec(source);
  }
  return specs;
}

interface ParsedLocation {
  readonly scope: "root" | "shared" | "module";
  readonly moduleName?: string;
  readonly layer?: "infrastructure" | "presentation" | "application" | "domain";
}

function classifyRelativePath(relPath: string): ParsedLocation {
  const parts = relPath.split("/");
  if (parts[0] === "shared") {
    return {
      scope: "shared",
      ...(parts[1] === "infrastructure" || parts[1] === "presentation" ? { layer: parts[1] } : {}),
    };
  }
  if (parts[0] === "modules" && parts[1]) {
    const layer = parts[2];
    return {
      scope: "module",
      moduleName: parts[1],
      ...(layer === "infrastructure" ||
      layer === "presentation" ||
      layer === "application" ||
      layer === "domain"
        ? { layer }
        : {}),
    };
  }
  return { scope: "root" };
}

describe("server K-Layered architecture boundaries", () => {
  it("enforces module isolation, layer direction, and core entrypoint imports", () => {
    const files = collectTsFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
      const fromLoc = classifyRelativePath(rel);
      const source = fs.readFileSync(file, "utf8");
      const specs = extractImportSpecifiers(source);

      for (const spec of specs) {
        if (spec.startsWith("@harness-control/core/")) {
          violations.push(`${rel}: must import only '@harness-control/core' root, got '${spec}'`);
          continue;
        }
        if (spec.includes("/packages/core/") || spec.includes("../core/")) {
          violations.push(`${rel}: relative import into core is forbidden ('${spec}')`);
          continue;
        }
        if (!spec.startsWith(".")) continue;

        const targetAbs = path.resolve(path.dirname(file), spec).replace(/\.js$/, ".ts");
        const targetRel = path.relative(SRC_ROOT, targetAbs).replace(/\\/g, "/");
        const toLoc = classifyRelativePath(targetRel);

        if (fromLoc.scope === "shared") {
          if (toLoc.scope !== "shared") {
            violations.push(`${rel}: shared/ must not import '${targetRel}'`);
          } else if (fromLoc.layer === "infrastructure" && toLoc.layer === "presentation") {
            violations.push(`${rel}: shared/infrastructure must not import shared/presentation`);
          }
        }

        if (fromLoc.scope === "module") {
          if (toLoc.scope === "root") {
            violations.push(`${rel}: module must not import composition root '${targetRel}'`);
          } else if (toLoc.scope === "module" && toLoc.moduleName !== fromLoc.moduleName) {
            violations.push(
              `${rel}: cross-module import forbidden ('${fromLoc.moduleName}' -> '${toLoc.moduleName}')`,
            );
          } else if (fromLoc.layer === "infrastructure" && toLoc.layer === "presentation") {
            violations.push(`${rel}: infrastructure must not import presentation ('${targetRel}')`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("preserves daemon shebang and required public exports", () => {
    const daemonSource = fs.readFileSync(path.join(SRC_ROOT, "daemon.ts"), "utf8");
    expect(daemonSource.startsWith("#!/usr/bin/env node\n")).toBe(true);

    expect(typeof serverExports.DaemonClient).toBe("function");
    expect(typeof serverExports.createServerApp).toBe("function");
    expect(typeof serverExports.createServerRuntime).toBe("function");
    expect(typeof serverExports.startDaemon).toBe("function");
    expect(typeof serverExports.NotificationEngine).toBe("function");
    expect(typeof serverExports.sendMacOsNotification).toBe("function");
    const pkg = JSON.parse(fs.readFileSync(path.join(SERVER_ROOT, "package.json"), "utf8")) as {
      version: string;
    };
    expect(serverExports.SERVER_VERSION).toBe(pkg.version);
  });
});
