import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = path.resolve(HERE, "../..");
const SRC_ROOT = path.join(CLI_ROOT, "src");

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) {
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

function resolveRelativeTarget(fromFile: string, spec: string): string | null {
  const raw = path.resolve(path.dirname(fromFile), spec).replace(/\.(js|jsx)$/, "");
  for (const ext of [".ts", ".tsx"]) {
    if (fs.existsSync(`${raw}${ext}`)) {
      return path.relative(SRC_ROOT, `${raw}${ext}`).replace(/\\/g, "/");
    }
  }
  return path.relative(SRC_ROOT, raw).replace(/\\/g, "/");
}

describe("cli K-Layered architecture boundaries", () => {
  it("enforces shared/ isolation, command/tui separation, and root-only workspace imports", () => {
    const files = collectSourceFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
      const source = fs.readFileSync(file, "utf8");
      const specs = extractImportSpecifiers(source);

      for (const spec of specs) {
        if (
          spec.startsWith("@harness-control/core/") ||
          spec.startsWith("@harness-control/server/")
        ) {
          violations.push(`${rel}: deep workspace import forbidden ('${spec}')`);
          continue;
        }
        if (
          spec.includes("/packages/") ||
          spec.includes("../core/") ||
          spec.includes("../server/")
        ) {
          violations.push(`${rel}: relative cross-package import forbidden ('${spec}')`);
          continue;
        }
        if (!spec.startsWith(".")) continue;

        const targetRel = resolveRelativeTarget(file, spec);
        if (!targetRel) continue;

        if (rel.startsWith("shared/") && targetRel.startsWith("presentation/")) {
          violations.push(`${rel}: shared/ must not import presentation/ ('${targetRel}')`);
        }

        if (
          rel.startsWith("presentation/cli/commands/") &&
          targetRel.startsWith("presentation/tui/views/")
        ) {
          violations.push(`${rel}: cli commands must not import tui views ('${targetRel}')`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("preserves bin.ts shebang and tui.tsx launchTui re-export", () => {
    const binSource = fs.readFileSync(path.join(SRC_ROOT, "bin.ts"), "utf8");
    expect(binSource.startsWith("#!/usr/bin/env node\n")).toBe(true);

    const tuiSource = fs.readFileSync(path.join(SRC_ROOT, "tui.tsx"), "utf8");
    expect(tuiSource).toContain("launchTui");
  });
});
