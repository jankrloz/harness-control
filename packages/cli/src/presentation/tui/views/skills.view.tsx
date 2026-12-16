import type { SkillRecord } from "@harness-control/core";
import type { FilterMode, SortMode } from "../tui.types.js";

export interface SkillsViewProps {
  readonly skills: readonly SkillRecord[];
  readonly visibleSkills: readonly SkillRecord[];
  readonly windowStart: number;
  readonly clampedIdx: number;
  readonly selectedSkill: SkillRecord | undefined;
  readonly filterMode: FilterMode;
  readonly sortMode: SortMode;
}

export function SkillsView({
  skills,
  visibleSkills,
  windowStart,
  clampedIdx,
  selectedSkill,
  filterMode,
  sortMode,
}: SkillsViewProps) {
  return (
    <box flexDirection="column" flexGrow={1} width="100%" gap={1}>
      <box border="round" borderColor="cyan" flexGrow={1} width="100%" flexDirection="column">
        <text bold color="cyan">
          {` Skills Inventory (${skills.length}) — Filter: ${filterMode} | Sort: ${sortMode}`}
        </text>
        {visibleSkills.length === 0 ? (
          <text color="yellow"> No skills match '{filterMode}'. Press [c] to clear.</text>
        ) : (
          visibleSkills.map((s, idx) => {
            const abs = windowStart + idx;
            const active = abs === clampedIdx;
            const harnesses = Array.from(
              new Set(
                s.exposures.map((e) =>
                  e.profile && e.profile !== "default"
                    ? `${e.harnessId}:${e.profile}`
                    : e.harnessId,
                ),
              ),
            ).join(",");
            const isOutdated = s.provenance.updateStatus.updateAvailable;
            return (
              <text key={s.id} color={active ? "cyan" : "white"} bold={active}>
                {active ? " ▸ " : "   "}
                {s.name.slice(0, 23).padEnd(24)} {s.provenance.author.slice(0, 14).padEnd(15)}{" "}
                {s.provenance.owningManager.padEnd(13)}{" "}
                {String(s.tokens.descriptionTokens).padStart(4)}t [{harnesses.slice(0, 18)}]
                {s.hasBrokenLinks ? " [BROKEN]" : ""}
                {s.hasDrift ? " [DRIFT]" : ""}
                {isOutdated ? " [OUTDATED]" : ""}
              </text>
            );
          })
        )}
      </box>

      {selectedSkill && (
        <box
          border="round"
          borderColor="brightBlack"
          height={7}
          width="100%"
          flexDirection="column"
        >
          <text bold color="white">
            {` Inspector [${clampedIdx + 1}/${skills.length}] ${selectedSkill.name}`}
          </text>
          <text dim>{` ${selectedSkill.description || "No description"}`}</text>
          <text>
            {` Tokens: desc=${selectedSkill.tokens.descriptionTokens} | fm=${selectedSkill.tokens.frontmatterTokens} | body=${selectedSkill.tokens.bodyTokens} | full=${selectedSkill.tokens.fullTokens} | projects=${selectedSkill.projectCount}`}
          </text>
          <text dim>
            {` Profiles: ${Array.from(new Set(selectedSkill.exposures.map((e) => `${e.harnessId}:${e.profile ?? "default"}`))).join(", ")}`}
          </text>
          <text color="cyan"> Actions: [x] Remove [U] Upgrade [m] Migrate to APM</text>
        </box>
      )}
    </box>
  );
}
