import type {
  HarnessDefinition,
  HarnessProfile,
  HarnessProfileConfig,
} from "../../../../shared/domain/index.js";

export interface ProfileRegistryPort {
  discoverProfiles(
    customProfiles?: readonly HarnessProfileConfig[],
    overrideHome?: string,
  ): readonly HarnessProfile[];
  resolveHarnesses(
    customHarnesses: readonly HarnessDefinition[],
    overrideHome?: string,
    customProfiles?: readonly HarnessProfileConfig[],
  ): readonly HarnessDefinition[];
}
