import { Check, Copy } from "lucide-react";
import { useState } from "react";

export function CopyableText({
  text,
  maxWidth = 320,
}: {
  readonly text: string;
  readonly maxWidth?: number | string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        minWidth: 0,
        maxWidth: "100%",
      }}
    >
      <span
        className="mono"
        title={text}
        style={{
          color: "var(--muted)",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          maxWidth,
        }}
      >
        {text}
      </span>
      <button
        type="button"
        className="icon-ghost-btn"
        aria-label={`Copy ${text}`}
        title={`Copy: ${text}`}
        onClick={(e) => {
          e.stopPropagation();
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          });
        }}
      >
        {copied ? <Check size={10} aria-hidden="true" /> : <Copy size={10} aria-hidden="true" />}
      </button>
    </span>
  );
}
