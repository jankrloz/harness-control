import type {
  HarnessDefinition,
  HarnessProfile,
  HarnessProfileConfig,
} from "../../../../shared/domain/index.js";
import {
  discoverHarnessProfiles,
  resolveHarnesses,
} from "../../../../shared/infrastructure/index.js";
import type { ProfileRegistryPort } from "../../domain/index.js";

export class HarnessRegistryAdapter implements ProfileRegistryPort {
  discoverProfiles(
    customProfiles: readonly HarnessProfileConfig[] = [],
    overrideHome?: string,
  ): readonly HarnessProfile[] {
    return discoverHarnessProfiles(customProfiles, overrideHome);
  }

  resolveHarnesses(
    customHarnesses: readonly HarnessDefinition[],
    overrideHome?: string,
    customProfiles: readonly HarnessProfileConfig[] = [],
  ): readonly HarnessDefinition[] {
    return resolveHarnesses(customHarnesses, overrideHome, customProfiles);
  }
}
