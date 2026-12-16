import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
