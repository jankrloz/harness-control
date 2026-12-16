import type { HarnessProfileConfig } from "../../../../shared/domain/index.js";
import { InvalidProfileException } from "../exceptions/invalid-profile.exception.js";

export function validateHarnessProfileConfig(config: HarnessProfileConfig): HarnessProfileConfig {
  const harnessId = config.harnessId.trim();
  const name = config.name.trim();
  const profilePath = config.path.trim();
  if (!harnessId || !name || !profilePath) {
    throw new InvalidProfileException("Harness profile requires harnessId, name, and path.", {
      harnessId,
      name,
      path: profilePath,
    });
  }
  return { harnessId, name, path: profilePath };
}
