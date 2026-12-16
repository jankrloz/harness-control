import { Copy, Link2, Link2Off } from "lucide-react";

export function LinkTypeIcon({
  linkType,
  size = 11,
}: {
  readonly linkType: "symlink-healthy" | "symlink-broken" | "physical-copy";
  readonly size?: number;
}) {
  if (linkType === "symlink-broken") {
    return <Link2Off size={size} aria-hidden="true" />;
  }
  if (linkType === "physical-copy") {
    return <Copy size={size} aria-hidden="true" />;
  }
  return <Link2 size={size} aria-hidden="true" />;
}
