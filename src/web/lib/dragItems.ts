import type { DragEvent } from "react";
import type { DriveItem } from "@shared/types";

/** Items being dragged inside FileNest. Kept in memory: the drag itself carries no names or ids. */
const TYPE = "application/x-filenest-items";
let current: DriveItem[] | null = null;

export function startItemDrag(e: DragEvent, items: DriveItem[]) {
  current = items;
  e.dataTransfer.setData(TYPE, "");
  e.dataTransfer.effectAllowed = "move";
}
export const endItemDrag = () => {
  current = null;
};
export const draggedItems = () => current;
export const isInternalDrag = (e: DragEvent) => !!current && e.dataTransfer.types.includes(TYPE);
/** Files dragged in from the computer. `"Files"` is a DOM constant, never translated. */
export const isFileDrag = (e: DragEvent) => e.dataTransfer.types.includes("Files");
