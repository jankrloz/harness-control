import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(HERE, "../..");
const SRC_ROOT = path.join(WEB_ROOT, "src");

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

function resolveImportToSrcRel(fromFile: string, spec: string): string | null {
  if (spec.startsWith("@shared/")) {
    return `shared/${spec.slice("@shared/".length)}`.replace(/\.(js|jsx)$/, "");
  }
  if (spec.startsWith("@modules/")) {
    return `modules/${spec.slice("@modules/".length)}`.replace(/\.(js|jsx)$/, "");
  }
  if (!spec.startsWith(".")) return null;
  const abs = path.resolve(path.dirname(fromFile), spec).replace(/\.(js|jsx)$/, "");
  return path.relative(SRC_ROOT, abs).replace(/\\/g, "/");
}

function moduleNameOf(relPath: string): string | null {
  const match = relPath.match(/^modules\/([^/]+)\//);
  return match?.[1] ?? null;
}

describe("web K-Layered architecture boundaries", () => {
  it("enforces shared/ isolation, zero cross-module imports, and root-only workspace imports", () => {
    const files = collectSourceFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(SRC_ROOT, file).replace(/\\/g, "/");
      const fromModule = moduleNameOf(rel);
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
        if (spec.includes("/packages/") || spec.includes("../../packages/")) {
          violations.push(`${rel}: relative import into packages/ forbidden ('${spec}')`);
          continue;
        }

        const targetRel = resolveImportToSrcRel(file, spec);
        if (!targetRel) continue;

        if (rel.startsWith("shared/")) {
          if (targetRel.startsWith("modules/") || targetRel.startsWith("app/")) {
            violations.push(`${rel}: shared/ must not import '${targetRel}'`);
          }
        }

        if (fromModule) {
          if (targetRel.startsWith("app/")) {
            violations.push(`${rel}: module '${fromModule}' must not import app/ ('${targetRel}')`);
          } else {
            const toModule = moduleNameOf(targetRel);
            if (toModule && toModule !== fromModule) {
              violations.push(
                `${rel}: cross-module import forbidden ('${fromModule}' -> '${toModule}')`,
              );
            }
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
