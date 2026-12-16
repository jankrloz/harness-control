import type { DryRunPreview } from "@harness-control/core";
import { useKeymap } from "@termuijs/jsx";

export function PreviewModal({
  preview,
  onConfirm,
  onCancel,
}: {
  readonly preview: DryRunPreview;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  useKeymap([
    { key: "y", action: onConfirm },
    { key: "return", action: onConfirm },
    { key: "n", action: onCancel },
    { key: "escape", action: onCancel },
  ]);

  return (
    <box border="round" borderColor="yellow" padding={1} flexDirection="column" width="100%">
      <text bold color="yellow">
        DRY-RUN PREVIEW: {preview.summary}
      </text>
      {preview.commands.length > 0 && (
        <box flexDirection="column">
          <text bold>Commands:</text>
          {preview.commands.map((c, i) => (
            <text key={i} color="cyan">
              $ {c.command} {c.args.join(" ")} {c.cwd ? `(cwd: ${c.cwd})` : ""}
            </text>
          ))}
        </box>
      )}
      {preview.pathChanges.length > 0 && (
        <box flexDirection="column">
          <text bold>Path changes:</text>
          {preview.pathChanges.map((p, i) => (
            <text key={i} color="magenta">
              [{p.operation}] {p.path} {p.target ? `-> ${p.target}` : ""}
            </text>
          ))}
        </box>
      )}
      {preview.warnings.length > 0 && (
        <box flexDirection="column">
          {preview.warnings.map((w, i) => (
            <text key={i} color="red">
              ! {w}
            </text>
          ))}
        </box>
      )}
      <text dim>Press [y/Enter] to execute or [n/Esc] to cancel</text>
    </box>
  );
}
