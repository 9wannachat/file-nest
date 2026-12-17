import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

interface Range {
  start: number;
  end: number;
  padTop: number;
  padBottom: number;
}

const OVERSCAN_ROWS = 8;
const FIRST_RENDER = 60;

/**
 * Renders only the rows near the viewport of a long list or grid whose rows all
 * have the same height. The height and column count are measured, not assumed, so
 * density, font size and breakpoints can change freely. `layout` is any string
 * that changes when the rows change shape (list/grid), to measure again.
 */
export function useWindowedRange(list: RefObject<HTMLElement | null>, count: number, enabled: boolean, layout: string) {
  const [range, setRange] = useState<Range>({ start: 0, end: FIRST_RENDER, padTop: 0, padBottom: 0 });
  const geometry = useRef({ pitch: 48, cols: 1 });

  /** `around`: make sure this index is rendered, whatever the scroll position says. */
  const measure = useCallback(
    (around?: number) => {
      const el = list.current;
      if (!el || !enabled) return;
      const cs = getComputedStyle(el);
      const row = el.querySelector<HTMLElement>("[data-row]");
      const cols = cs.display === "grid" ? Math.max(1, cs.gridTemplateColumns.split(" ").length) : 1;
      const pitch = row?.offsetHeight ? row.offsetHeight + (parseFloat(cs.rowGap) || 0) : geometry.current.pitch;
      geometry.current = { pitch, cols };

      const root = el.closest<HTMLElement>("[data-scroll-root]");
      const visible = Math.ceil((root?.clientHeight ?? 0) / pitch) + 1;
      const past = root ? root.getBoundingClientRect().top - el.getBoundingClientRect().top : 0;
      const first = around === undefined ? Math.floor(past / pitch) : Math.floor(around / cols) - Math.floor(visible / 2);
      const rows = Math.ceil(count / cols);
      const from = Math.max(0, Math.min(rows - 1, first - OVERSCAN_ROWS));
      const to = Math.max(from + 1, Math.min(rows, first + visible + OVERSCAN_ROWS));
      const next = { start: from * cols, end: Math.min(count, to * cols), padTop: from * pitch, padBottom: (rows - to) * pitch };
      setRange((cur) =>
        cur.start === next.start && cur.end === next.end && cur.padTop === next.padTop && cur.padBottom === next.padBottom ? cur : next,
      );
    },
    [list, count, enabled],
  );

  useLayoutEffect(() => {
    if (!enabled) return;
    measure();
    const root = list.current?.closest<HTMLElement>("[data-scroll-root]");
    if (!root) return;
    let frame = 0;
    const on = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    root.addEventListener("scroll", on, { passive: true });
    const ro = new ResizeObserver(on);
    ro.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", on);
      ro.disconnect();
    };
  }, [enabled, measure, list, layout]);

  /** Scroll so that `index` is on screen and render it. */
  const reveal = useCallback(
    (index: number) => {
      const el = list.current;
      const root = el?.closest<HTMLElement>("[data-scroll-root]");
      const { pitch, cols } = geometry.current;
      if (el && root) {
        const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
        root.scrollTop = top + Math.floor(index / cols) * pitch - root.clientHeight / 2;
      }
      measure(index);
    },
    [list, measure],
  );

  return enabled ? { ...range, end: Math.min(range.end, count), reveal } : { start: 0, end: count, padTop: 0, padBottom: 0, reveal };
}
