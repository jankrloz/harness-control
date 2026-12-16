import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CORE_SRC_DIR = path.resolve(THIS_DIR, "../../src");

type Layer = "domain" | "application" | "infrastructure";

interface FileLocation {
  readonly relPath: string;
  readonly absPath: string;
  readonly scope: "entrypoint" | "shared" | "module";
  readonly moduleName?: string;
  readonly layer?: Layer;
}

const EXPECTED_MODULES = new Set([
  "profiles",
  "inventory",
  "primitives",
  "apm",
  "telemetry",
  "actions",
  "notifications",
]);

async function collectTsFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectTsFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results.sort();
}

function classifyFile(absPath: string): FileLocation | null {
  const relPath = path.relative(CORE_SRC_DIR, absPath).replace(/\\/g, "/");
  if (relPath === "index.ts") {
    return { relPath, absPath, scope: "entrypoint" };
  }

  const sharedMatch = relPath.match(/^shared\/(domain|application|infrastructure)\/.+\.ts$/);
  if (sharedMatch?.[1]) {
    return {
      relPath,
      absPath,
      scope: "shared",
      layer: sharedMatch[1] as Layer,
    };
  }

  const moduleMatch = relPath.match(
    /^modules\/([a-z0-9-]+)\/(domain|application|infrastructure)\/.+\.ts$/,
  );
  if (moduleMatch?.[1] && moduleMatch[2]) {
    return {
      relPath,
      absPath,
      scope: "module",
      moduleName: moduleMatch[1],
      layer: moduleMatch[2] as Layer,
    };
  }

  return null;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function extractModuleSpecifiers(sourceText: string): string[] {
  const cleaned = stripComments(sourceText);
  const specifiers: string[] = [];

  // Static import / re-export: import ... from "...", export ... from "..."
  const fromRe = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const match of cleaned.matchAll(fromRe)) {
    if (match[1]) specifiers.push(match[1]);
  }

  // Dynamic import("...") or type import("...") or require("...")
  const callRe = /\b(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of cleaned.matchAll(callRe)) {
    if (match[1]) specifiers.push(match[1]);
  }

  return Array.from(new Set(specifiers));
}

function resolveRelativeTarget(fromAbsPath: string, specifier: string): string {
  const withoutJs = specifier.endsWith(".js") ? `${specifier.slice(0, -3)}.ts` : specifier;
  return path.resolve(path.dirname(fromAbsPath), withoutJs);
}

describe("K-Layered architecture boundaries (@harness-control/core)", () => {
  it("places every source file inside src/index.ts, src/shared/<layer>/, or src/modules/<context>/<layer>/", async () => {
    const files = await collectTsFiles(CORE_SRC_DIR);
    expect(files.length).toBeGreaterThan(20);

    const invalid: string[] = [];
    const foundModules = new Set<string>();

    for (const file of files) {
      const classified = classifyFile(file);
      if (!classified) {
        invalid.push(path.relative(CORE_SRC_DIR, file).replace(/\\/g, "/"));
        continue;
      }
      if (classified.scope === "module" && classified.moduleName) {
        foundModules.add(classified.moduleName);
      }
    }

    expect(invalid).toEqual([]);
    for (const mod of EXPECTED_MODULES) {
      expect(foundModules.has(mod)).toBe(true);
    }
  });

  it("enforces strict K-Layered dependency directions, zero framework/Node imports in domain/application, and zero cross-module imports", async () => {
    const files = await collectTsFiles(CORE_SRC_DIR);
    const violations: string[] = [];

    for (const file of files) {
      const source = classifyFile(file);
      if (!source || source.scope === "entrypoint") continue;

      const content = await fs.readFile(file, "utf8");
      const specifiers = extractModuleSpecifiers(content);

      for (const spec of specifiers) {
        if (
          spec.startsWith("@domain") ||
          spec.startsWith("@application") ||
          spec.startsWith("@infrastructure") ||
          spec.startsWith("@shared") ||
          spec.startsWith("@modules")
        ) {
          violations.push(`${source.relPath}: disallowed path alias '${spec}'`);
          continue;
        }

        const isRelative = spec.startsWith("./") || spec.startsWith("../");
        if (!isRelative) {
          if (source.layer === "domain" || source.layer === "application") {
            violations.push(
              `${source.relPath} (${source.layer}): forbidden external/Node import '${spec}'`,
            );
          }
          continue;
        }

        const targetAbs = resolveRelativeTarget(file, spec);
        const target = classifyFile(targetAbs);
        if (!target) {
          violations.push(
            `${source.relPath}: relative import '${spec}' resolves outside K-Layered layout`,
          );
          continue;
        }

        if (target.scope === "entrypoint") {
          violations.push(
            `${source.relPath}: internal file must not import package entrypoint '${spec}'`,
          );
          continue;
        }

        if (source.scope === "shared" && target.scope === "module") {
          violations.push(
            `${source.relPath}: shared/${source.layer} must not import module '${target.moduleName}' (${spec})`,
          );
          continue;
        }

        if (
          source.scope === "module" &&
          target.scope === "module" &&
          source.moduleName !== target.moduleName
        ) {
          violations.push(
            `${source.relPath}: cross-module import from '${source.moduleName}' to '${target.moduleName}' (${spec})`,
          );
          continue;
        }

        if (source.layer === "domain" && target.layer !== "domain") {
          violations.push(
            `${source.relPath}: domain layer must not import ${target.scope}/${target.layer} (${spec})`,
          );
        }

        if (source.layer === "application" && target.layer === "infrastructure") {
          violations.push(
            `${source.relPath}: application layer must not import ${target.scope}/infrastructure (${spec})`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("enforces kebab-case file naming and K-Layered kind suffixes", async () => {
    const files = await collectTsFiles(CORE_SRC_DIR);
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(CORE_SRC_DIR, file).replace(/\\/g, "/");
      const base = path.basename(rel);
      if (!/^[a-z0-9.-]+\.ts$/.test(base)) {
        violations.push(`${rel}: filename must be kebab-case`);
      }
      if (rel.includes("/domain/exceptions/") && !base.endsWith(".exception.ts")) {
        violations.push(`${rel}: domain exception must end with .exception.ts`);
      }
      if (rel.includes("/domain/ports/") && !base.endsWith(".port.ts")) {
        violations.push(`${rel}: domain port must end with .port.ts`);
      }
      if (rel.includes("/infrastructure/adapters/") && !base.endsWith(".adapter.ts")) {
        violations.push(`${rel}: infrastructure adapter must end with .adapter.ts`);
      }
    }

    expect(violations).toEqual([]);
  });
});
