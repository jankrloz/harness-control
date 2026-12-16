import type { SkillRecord } from "@harness-control/core";
import { FolderGit2, Globe } from "lucide-react";

export function SkillScopeBadges({ skill }: { readonly skill: SkillRecord }) {
  const hasUser = skill.exposures.some((e) => e.scope === "global");
  const hasProject = skill.exposures.some((e) => e.scope === "project");
  const profiles = Array.from(
    new Set(skill.exposures.map((e) => e.profile).filter((p): p is string => Boolean(p))),
  );
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
      {hasUser && (
        <span className="badge" title="User / global scope">
          <Globe size={10} aria-hidden="true" />
          <span>user</span>
        </span>
      )}
      {hasProject && (
        <span className="badge" title="Project / workspace scope">
          <FolderGit2 size={10} aria-hidden="true" />
          <span>project</span>
        </span>
      )}
      {!hasUser && !hasProject && <span className="badge">—</span>}
      {profiles.map((p) => (
        <span key={p} className="badge warn" title={`Profile: ${p}`}>
          {p}
        </span>
      ))}
    </span>
  );
}
