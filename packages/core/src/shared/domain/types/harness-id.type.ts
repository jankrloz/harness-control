export type BuiltinHarnessId =
  | "claude"
  | "copilot-app"
  | "copilot-cowork"
  | "gemini"
  | "grok-bot"
  | "grok-build"
  | "grok-cloud"
  | "hermes"
  | "kiro"
  | "openclaw"
  | "pi"
  | "deepseek"
  | "antigravity"
  | "codex"
  | "copilot"
  | "cursor"
  | "opencode"
  | "windsurf";

export type HarnessId = BuiltinHarnessId | (string & {});
