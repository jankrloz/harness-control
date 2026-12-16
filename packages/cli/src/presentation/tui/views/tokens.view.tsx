import type { InventoryResponse } from "@harness-control/server";

export function TokensView({ telemetry }: { readonly telemetry: InventoryResponse["telemetry"] }) {
  return (
    <row gap={1} flexGrow={1} width="100%">
      <box border="round" borderColor="cyan" flexGrow={1} height="100%" flexDirection="column">
        <text bold color="cyan">
          {" "}
          By Harness (Desc Tokens)
        </text>
        {telemetry.byHarness.slice(0, 12).map((h) => (
          <text key={h.harnessId}>
            {` ${h.harnessId.padEnd(16)} ${String(h.skillCount).padStart(3)}sk desc:${String(h.tokens.descriptionTokens).padStart(6)}t full:${String(h.tokens.fullTokens).padStart(7)}t`}
          </text>
        ))}
      </box>
      <box border="round" borderColor="blue" flexGrow={1} height="100%" flexDirection="column">
        <text bold color="blue">
          {" "}
          By Source
        </text>
        {telemetry.byAuthor.slice(0, 12).map((a) => (
          <text key={a.author}>
            {` ${a.author.slice(0, 18).padEnd(19)} ${String(a.skillCount).padStart(3)}sk desc:${String(a.tokens.descriptionTokens).padStart(6)}t full:${String(a.tokens.fullTokens).padStart(7)}t`}
          </text>
        ))}
      </box>
    </row>
  );
}
