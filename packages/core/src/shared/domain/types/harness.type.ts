import type { HarnessId } from "./harness-id.type.js";
import type { PrimitiveKind } from "./primitive-kind.type.js";

export type HarnessSupportLevel = "full" | "partial" | "custom";

export interface HarnessDefinition {
  readonly id: HarnessId;
  readonly displayName: string;
  readonly supportLevel: HarnessSupportLevel;
  readonly globalSkillDirs: readonly string[];
  readonly projectSkillDirs: readonly string[];
  readonly cliBinary?: string;
  readonly listCommand?: readonly string[];
  readonly supportedPrimitives: readonly PrimitiveKind[];
}

export interface HarnessProfileConfig {
  readonly harnessId: HarnessId;
  readonly name: string;
  readonly path: string;
}

export interface HarnessProfile {
  readonly id: string;
  readonly harnessId: HarnessId;
  readonly name: string;
  readonly path: string;
  readonly source: "auto" | "custom" | "env" | "default";
  readonly envVar?: string;
  readonly exists: boolean;
}

export interface HarnessProfileRef {
  readonly harnessId: HarnessId;
  readonly name: string;
  readonly path: string;
}
