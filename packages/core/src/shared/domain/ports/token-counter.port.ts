import type { TokenFootprint } from "../types/tokens.type.js";

export interface TokenCounterPort {
  countText(text: string): number;
  measureSkill(
    description: string,
    frontmatterRaw: string,
    bodyRaw: string,
    fullRaw: string,
  ): TokenFootprint;
}
