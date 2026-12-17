import { useRef, type MouseEvent, type PointerEvent } from "react";

const HOLD_MS = 450;
const MOVE_PX = 10;

/**
 * Touch long press on rows inside a container. iOS never fires `contextmenu`
 * and Android does, so both paths lead to the same callback. The click that
 * follows the press is swallowed. Every action also has a visible button.
 */
export function useLongPress(enabled: boolean, onLongPress: (target: HTMLElement) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    clearTimeout(timer.current);
    origin.current = null;
  };
  const fire = (target: HTMLElement) => {
    cancel();
    if (fired.current) return;
    fired.current = true;
    navigator.vibrate?.(10);
    onLongPress(target);
  };
  if (!enabled) return {};
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      fired.current = false;
      cancel();
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      const target = e.target as HTMLElement;
      origin.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => fire(target), HOLD_MS);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const o = origin.current;
      if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > MOVE_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault();
      fire(e.target as HTMLElement);
    },
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
