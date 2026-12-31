import { getEncoding, type Tiktoken } from "js-tiktoken";
import type { TokenCounterPort, TokenFootprint } from "../../domain/index.js";

const MAX_CACHE_ENTRIES = 2048;
const MAX_CACHED_TEXT_LENGTH = 65_536;

export class TiktokenCounter implements TokenCounterPort {
  private readonly encoder: Tiktoken;
  private readonly countCache = new Map<string, number>();

  constructor(encodingName: "cl100k_base" | "o200k_base" = "cl100k_base") {
    this.encoder = getEncoding(encodingName);
  }

  countText(text: string): number {
    if (!text) return 0;
    const cacheable = text.length <= MAX_CACHED_TEXT_LENGTH;
    if (cacheable) {
      const cached = this.countCache.get(text);
      if (cached !== undefined) return cached;
    }
    const count = this.encoder.encode(text).length;
    if (cacheable) {
      if (this.countCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = this.countCache.keys().next().value;
        if (oldestKey !== undefined) this.countCache.delete(oldestKey);
      }
      this.countCache.set(text, count);
    }
    return count;
  }

  measureSkill(
    description: string,
    frontmatterRaw: string,
    bodyRaw: string,
    fullRaw: string,
  ): TokenFootprint {
    return {
      descriptionTokens: this.countText(description),
      frontmatterTokens: this.countText(frontmatterRaw),
      bodyTokens: this.countText(bodyRaw),
      fullTokens: this.countText(fullRaw),
    };
  }
}
