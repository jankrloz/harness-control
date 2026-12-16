/**
 * Supported extension primitives across AI coding harnesses.
 */
export type PrimitiveKind = "skill" | "mcp" | "hook" | "command" | "lsp" | "prompt";

export const ALL_PRIMITIVE_KINDS: readonly PrimitiveKind[] = [
  "skill",
  "mcp",
  "hook",
  "command",
  "lsp",
  "prompt",
] as const;
