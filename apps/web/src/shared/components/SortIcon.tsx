import type { SortDirection } from "@shared/contracts/contracts";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

export function SortIcon({ direction }: { readonly direction?: SortDirection | undefined }) {
  if (direction === "ascending") return <ArrowUp size={12} aria-hidden="true" />;
  if (direction === "descending") return <ArrowDown size={12} aria-hidden="true" />;
  return <ArrowUpDown size={12} opacity={0.4} aria-hidden="true" />;
}
