import { Dialog as DialogPrimitive } from "radix-ui";
import { useRef, type PointerEvent } from "react";
import { cn } from "@/lib/utils";

const CLOSE_AFTER_PX = 90;

/** Drag an element down to close the surrounding dialog. Returns pointer handlers; the target needs `touch-action: none`. */
export function useSwipeDown(surface: () => HTMLElement | null, onClose: () => void) {
  const start = useRef<number | null>(null);
  const move = (dy: number, animate: boolean) => {
    const el = surface();
    if (!el) return;
    el.style.transition = animate ? "translate var(--motion-base) var(--ease-emphasized)" : "none";
    el.style.translate = dy > 0 ? `0 ${dy}px` : "";
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" || !e.isPrimary) return;
      start.current = e.clientY;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (start.current !== null) move(e.clientY - start.current, false);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (start.current === null) return;
      const dy = e.clientY - start.current;
      start.current = null;
      if (dy > CLOSE_AFTER_PX) onClose();
      else move(0, true);
    },
    onPointerCancel: () => {
      if (start.current === null) return;
      start.current = null;
      move(0, true);
    },
  };
}

/** Grab bar at the top of a bottom sheet. Touch only: keyboard and screen-reader users have the Close button and Escape. */
export function SwipeHandle({ className }: { className?: string }) {
  const handle = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const swipe = useSwipeDown(
    () => handle.current?.closest<HTMLElement>('[role="dialog"]') ?? null,
    () => close.current?.click(),
  );
  return (
    <>
      <div ref={handle} aria-hidden {...swipe} className={cn("absolute inset-x-12 top-0 flex h-7 touch-none justify-center pt-2", className)}>
        <span className="h-1 w-9 rounded-full bg-muted-foreground/40" />
      </div>
      <DialogPrimitive.Close ref={close} hidden tabIndex={-1} />
    </>
  );
}
