import { cn } from "@shared/lib/utils";
import type { MouseEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface ContextMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly tone?: "default" | "danger";
  readonly disabled?: boolean;
  readonly separatorBefore?: boolean;
  readonly onSelect: () => void;
}

export interface ContextMenuState {
  readonly x: number;
  readonly y: number;
  readonly items: readonly ContextMenuItem[];
}

export function useContextMenu() {
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  const openContextMenu = (e: MouseEvent, items: readonly ContextMenuItem[]) => {
    if (items.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const closeContextMenu = () => setMenu(null);

  return { menu, openContextMenu, closeContextMenu };
}

export function ContextMenuPortal({
  menu,
  onClose,
}: {
  readonly menu: ContextMenuState | null;
  readonly onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!menu) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = ref.current?.getBoundingClientRect();
    const width = rect?.width ?? 192;
    const height = rect?.height ?? 180;
    const left = Math.max(8, Math.min(menu.x, vw - width - 8));
    const top = Math.max(8, Math.min(menu.y, vh - height - 8));
    setPos({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onPointerDown = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onScroll = () => onClose();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="Context menu"
      style={{ position: "fixed", left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
      className="z-[100] min-w-[184px] overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--panel)] p-1 text-[var(--fg)] shadow-xl"
    >
      {menu.items.map((item) => (
        <div key={item.id}>
          {item.separatorBefore && <div className="my-1 h-px bg-[var(--border)]" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={cn(
              "flex w-full cursor-pointer select-none items-center gap-2 rounded-md border-0 bg-transparent px-2.5 py-1.5 text-left text-[12.5px] outline-none transition-colors disabled:pointer-events-none disabled:opacity-45",
              item.tone === "danger"
                ? "text-[var(--danger)] hover:bg-[var(--danger-soft)] focus-visible:bg-[var(--danger-soft)]"
                : "text-[var(--fg)] hover:bg-[var(--panel-hover)] focus-visible:bg-[var(--panel-hover)]",
            )}
          >
            {item.icon && (
              <span className="inline-flex shrink-0 items-center opacity-80" aria-hidden="true">
                {item.icon}
              </span>
            )}
            <span>{item.label}</span>
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
