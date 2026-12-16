import type { ApmOutdatedEntry, ApmScope } from "../../domain/index.js";

/**
 * Parses `apm outdated` Rich ASCII table output, reconstructing wrapped multi-line package specs.
 */
export function parseApmOutdatedOutput(
  stdout: string,
  scope: ApmScope,
  rootDir: string,
): readonly ApmOutdatedEntry[] {
  const rows: Array<{
    packageSpec: string;
    current: string;
    latest: string;
    status: string;
    source: string;
  }> = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    if (/^\|[-+=]+\|$/.test(trimmed)) continue;

    const cells = trimmed.slice(1, -1).split("|");
    if (cells.length < 5) continue;

    const pkg = (cells[0] ?? "").trim();
    const cur = (cells[1] ?? "").trim();
    const lat = (cells[2] ?? "").trim();
    const sta = (cells[3] ?? "").trim();
    const src = (cells[4] ?? "").trim();

    if (pkg === "Package" && sta === "Status") continue;

    if (sta.length > 0 || cur.length > 0) {
      rows.push({
        packageSpec: pkg,
        current: cur,
        latest: lat,
        status: sta,
        source: src,
      });
    } else if (rows.length > 0) {
      const prev = rows[rows.length - 1]!;
      if (pkg) prev.packageSpec += pkg;
      if (lat) prev.latest = prev.latest ? `${prev.latest} ${lat}` : lat;
      if (src) prev.source = prev.source ? `${prev.source} ${src}` : src;
    }
  }

  return rows
    .filter((r) => r.packageSpec.length > 0)
    .map((r) => {
      const lowerStatus = r.status.toLowerCase();
      const status: ApmOutdatedEntry["status"] =
        lowerStatus === "outdated"
          ? "outdated"
          : lowerStatus === "up-to-date" || lowerStatus === "ok"
            ? "up-to-date"
            : "unknown";
      return {
        packageSpec: r.packageSpec,
        current: r.current,
        latest: r.latest,
        status,
        source: r.source,
        scope,
        rootDir,
      };
    });
}
