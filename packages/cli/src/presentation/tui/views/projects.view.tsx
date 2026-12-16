import type { SkillRecord } from "@harness-control/core";

export function ProjectsView({ skills }: { readonly skills: readonly SkillRecord[] }) {
  return (
    <box border="round" borderColor="yellow" flexGrow={1} width="100%" flexDirection="column">
      <text bold color="yellow">
        {" "}
        Cross-Project Aggregation & Drift
      </text>
      {skills
        .filter((s) => s.projectCount > 0)
        .slice(0, 16)
        .map((s) => (
          <text key={s.id} color={s.hasDrift ? "yellow" : "green"}>
            {` ${s.name.slice(0, 24).padEnd(25)} (${s.projectCount} proj)${s.hasDrift ? " [DRIFT]" : " [SYNC] "} ${s.projectPaths[0] ?? ""}`}
          </text>
        ))}
    </box>
  );
}
