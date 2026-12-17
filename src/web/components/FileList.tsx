import { ArrowDown, ArrowUp, CheckSquare, Globe, MoreVertical, Users } from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { DriveItem } from "@shared/types";
import { ItemIcon } from "@/components/FileIcon";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useLongPress } from "@/hooks/use-long-press";
import { useIsMobile, useMediaQuery } from "@/hooks/use-mobile";
import { useWindowedRange } from "@/hooks/use-windowed-range";
import { draggedItems, endItemDrag, isInternalDrag, startItemDrag } from "@/lib/dragItems";
import { useEvent } from "@/lib/hooks";
import { cn, formatBytes, formatDate, formatShortDate } from "@/lib/utils";
import { t, useLocale } from "@/i18n";

export interface ItemAction {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
  separatorBefore?: boolean;
  shortcut?: string;
}

export type SortKey = "name" | "updated" | "size";
export type SortState = { key: SortKey; dir: "asc" | "desc" };
export type ViewMode = "list" | "grid";

/** Longer lists render only the rows near the viewport. */
const WINDOW_FROM = 100;

export const itemKey = (i: DriveItem) => `${i.kind}:${i.id}`;

export function sortItems(items: DriveItem[], sort: SortState): DriveItem[] {
  const dir = sort.dir === "asc" ? 1 : -1;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const by = (a: DriveItem, b: DriveItem) => {
    if (sort.key === "size") return ((a.kind === "file" ? a.size : -1) - (b.kind === "file" ? b.size : -1)) * dir;
    if (sort.key === "updated") return ((a.trashedAt ?? a.updatedAt) - (b.trashedAt ?? b.updatedAt)) * dir;
    return collator.compare(a.name, b.name) * dir;
  };
  // Folders always first.
  return [...items].sort((a, b) => (a.kind === b.kind ? by(a, b) : a.kind === "folder" ? -1 : 1));
}

/** The ⋯ button. The menu itself is created on first use: most rows never open one. */
function RowMenu({ item, actionsFor, tabIndex }: { item: DriveItem; actionsFor: (i: DriveItem) => ItemAction[]; tabIndex: number }) {
  const [used, setUsed] = useState(false);
  const [open, setOpen] = useState(false);
  const button = (
    <Button
      size="icon-sm"
      variant="ghost"
      tabIndex={tabIndex}
      className="tap-target text-muted-foreground hover:text-foreground"
      aria-label={t("Actions for {name}", { name: item.name })}
      aria-haspopup="menu"
      {...(used ? {} : { "aria-expanded": false, onClick: () => (setUsed(true), setOpen(true)) })}
    >
      <MoreVertical />
    </Button>
  );
  if (!used) return button;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {open
          ? actionsFor(item).map((a) => (
              <div key={a.id}>
                {a.separatorBefore ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem variant={a.destructive ? "destructive" : "default"} onSelect={a.onSelect}>
                  {a.icon}
                  {a.label}
                  {a.shortcut ? <DropdownMenuShortcut>{a.shortcut}</DropdownMenuShortcut> : null}
                </DropdownMenuItem>
              </div>
            ))
          : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Bottom sheet with an item's actions (phones). */
function ActionsSheet({ item, actions, onClose }: { item: DriveItem | null; actions: ItemAction[]; onClose: () => void }) {
  // Keep the last item while the sheet slides out.
  const last = useRef<{ item: DriveItem; actions: ItemAction[] } | null>(null);
  if (item) last.current = { item, actions };
  const shown = last.current;
  return (
    <Sheet open={!!item} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom">
        {shown ? (
          <>
            <SheetHeader className="pb-0">
              <SheetTitle className="flex items-center gap-2 pr-10">
                <ItemIcon item={shown.item} className="size-5 shrink-0" />
                <span className="truncate">{shown.item.name}</span>
              </SheetTitle>
              <SheetDescription className="sr-only">{t("Actions")}</SheetDescription>
            </SheetHeader>
            <ul className="px-2" role="menu" aria-label={t("Actions for {name}", { name: shown.item.name })}>
              {shown.actions.map((a) => (
                <li key={a.id} role="none">
                  {a.separatorBefore ? <div className="my-1 h-px bg-border" /> : null}
                  <button
                    type="button"
                    role="menuitem"
                    className={cn(
                      "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent [&_svg]:size-5 [&_svg]:text-muted-foreground",
                      a.destructive && "text-destructive [&_svg]:text-destructive",
                    )}
                    onClick={() => {
                      onClose();
                      a.onSelect();
                    }}
                  >
                    {a.icon}
                    {a.label}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function SharingMarks({ item }: { item: DriveItem }) {
  if (item.kind !== "file") return null;
  const shared = t("Shared with {sharedWithCount}", { sharedWithCount: item.sharedWithCount });
  return (
    <>
      {item.hasPublicLink ? (
        <span role="img" aria-label={t("Public link")} title={t("Anyone with the link")} className="shrink-0 text-primary">
          <Globe className="size-3.5" aria-hidden />
        </span>
      ) : null}
      {item.sharedWithCount > 0 ? (
        <span role="img" aria-label={shared} title={shared} className="shrink-0 text-muted-foreground">
          <Users className="size-3.5" aria-hidden />
        </span>
      ) : null}
    </>
  );
}

function SortHeader({ k, sort, onSort, children, className }: { k: SortKey; sort: SortState; onSort: (k: SortKey) => void; children: string; className?: string }) {
  const active = sort.key === k;
  return (
    <button
      type="button"
      onClick={() => onSort(k)}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
        active && "text-foreground",
        className,
      )}
      aria-label={t(!active ? "Sort by {col}" : sort.dir === "asc" ? "Sort by {col}, ascending" : "Sort by {col}, descending", { col: String(children) })}
    >
      {children}
      {active ? sort.dir === "asc" ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" /> : null}
    </button>
  );
}

interface RowProps {
  item: DriveItem;
  index: number;
  total: number;
  view: ViewMode;
  selected: boolean;
  /** This row holds the list's single tab stop. */
  current: boolean;
  dropTarget: boolean;
  selectable: boolean;
  /** Phones show checkboxes only while selecting. */
  showCheckbox: boolean;
  showOwner: boolean;
  draggable: boolean;
  mobile: boolean;
  actionsFor: (i: DriveItem) => ItemAction[];
  onToggle: (index: number, on: boolean) => void;
  onMenu: (item: DriveItem) => void;
}

/** One row or tile. Memoized: selection, focus and upload progress re-render only what changed. */
const Row = memo(function Row(p: RowProps) {
  useLocale();
  const { item, index, view, selected, mobile } = p;
  const tab = p.current ? 0 : -1;
  const when = item.trashedAt ?? item.updatedAt;
  const size = item.kind === "file" ? formatBytes(item.size) : null;
  const owner = item.kind !== "file" ? "" : item.isOwner ? t("me") : (item.owner.name ?? item.owner.email);
  const meta = [size, formatShortDate(when), p.showOwner && owner].filter(Boolean).join(" · ");
  const checkbox =
    p.selectable && p.showCheckbox ? (
      <Checkbox
        checked={selected}
        tabIndex={tab}
        onCheckedChange={(v) => p.onToggle(index, v === true)}
        aria-label={t("Select {name}", { name: item.name })}
        className="size-5 bg-card after:absolute after:-inset-[13px] md:size-4 md:after:-inset-2"
      />
    ) : null;
  const menu = mobile ? (
    <Button
      size="icon"
      variant="ghost"
      tabIndex={tab}
      className="tap-target text-muted-foreground"
      aria-label={t("Actions for {name}", { name: item.name })}
      aria-haspopup="dialog"
      onClick={() => p.onMenu(item)}
    >
      <MoreVertical />
    </Button>
  ) : (
    <RowMenu item={item} actionsFor={p.actionsFor} tabIndex={tab} />
  );
  const shared = {
    role: "listitem",
    "data-row": "",
    "data-index": index,
    "aria-setsize": p.total,
    "aria-posinset": index + 1,
    tabIndex: tab,
    draggable: p.draggable,
    "aria-label": t(item.kind === "folder" ? "Folder {name}" : "File {name}", { name: item.name }),
  } as const;
  const base =
    "group relative scroll-mt-32 scroll-mb-32 outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:ring-inset";

  if (view === "grid")
    return (
      <div
        {...shared}
        className={cn(
          base,
          "flex flex-col rounded-lg border bg-card transition-colors hover:border-foreground/20 hover:bg-accent/50",
          selected && "border-primary/50 bg-selected hover:bg-selected",
          p.dropTarget && "bg-selected ring-2 ring-primary",
        )}
      >
        {checkbox ? (
          <div
            className={cn(
              "absolute top-2.5 left-2.5 z-1 transition-opacity",
              !selected && "pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100",
            )}
          >
            {checkbox}
          </div>
        ) : null}
        <button type="button" data-open tabIndex={-1} className="flex min-w-0 flex-col text-left outline-none">
          <span className="flex h-20 items-center justify-center md:h-24">
            <ItemIcon item={item} className="size-10 stroke-[1.25]" />
          </span>
          <span className="flex min-w-0 items-center gap-1.5 pr-11 pl-3 md:pr-9">
            <span className="truncate text-sm font-medium" title={item.name}>
              {item.name}
            </span>
            <SharingMarks item={item} />
          </span>
          <span className="truncate pt-0.5 pr-11 pb-2.5 pl-3 text-xs text-muted-foreground md:pr-9">{meta}</span>
        </button>
        <div className="absolute right-0 bottom-1 md:right-1 md:bottom-2">{menu}</div>
      </div>
    );

  return (
    <div
      {...shared}
      className={cn(
        base,
        "grid min-h-[56px] items-center gap-3 border-b border-border/70 pl-3 transition-colors hover:bg-accent/60 md:min-h-[40px] md:rounded-md md:pr-1",
        // Phones: the hidden checkbox cell takes no column.
        checkbox ? "grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)_auto]",
        p.showOwner
          ? "md:grid-cols-[1.25rem_minmax(0,1fr)_8.5rem_5rem_2.25rem] lg:grid-cols-[1.25rem_minmax(0,1fr)_9rem_8.5rem_5rem_2.25rem]"
          : "md:grid-cols-[1.25rem_minmax(0,1fr)_8.5rem_5rem_2.25rem]",
        selected && "bg-selected hover:bg-selected",
        p.dropTarget && "bg-selected ring-2 ring-primary ring-inset",
      )}
    >
      <span className={cn("flex justify-center", !checkbox && "max-md:hidden")}>{checkbox}</span>
      <button type="button" data-open tabIndex={-1} className="flex h-full min-w-0 items-center gap-3 text-left outline-none">
        <ItemIcon item={item} className="size-6 shrink-0 stroke-[1.75] md:size-[1.125rem]" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium" title={item.name}>
            {item.name}
          </span>
          <span className="block truncate text-xs text-muted-foreground md:hidden">{meta}</span>
        </span>
        <SharingMarks item={item} />
      </button>
      {p.showOwner ? <span className="hidden truncate text-sm text-muted-foreground lg:block">{owner}</span> : null}
      <span className="hidden truncate text-sm text-muted-foreground tabular-nums md:block" title={formatDate(when)}>
        {formatShortDate(when)}
      </span>
      <span className="hidden text-right text-sm text-muted-foreground tabular-nums md:block">{size ?? "—"}</span>
      <span className="flex justify-end">{menu}</span>
    </div>
  );
});

interface Props {
  items: DriveItem[];
  actionsFor: (item: DriveItem) => ItemAction[];
  onOpen: (item: DriveItem) => void;
  /** Space bar. */
  onPreview?: (item: DriveItem) => void;
  /** The row that has keyboard focus or was clicked last. */
  onCurrentChange?: (item: DriveItem) => void;
  /** Drag and drop onto a folder. Omit where items cannot be moved. */
  onMoveItems?: (items: DriveItem[], folderId: string) => void;
  canDrag?: (item: DriveItem) => boolean;
  showOwner?: boolean;
  dateLabel?: string;
  view?: ViewMode;
  sort: SortState;
  onSort: (key: SortKey) => void;
  selected?: Set<string>;
  onSelectedChange?: (next: Set<string>) => void;
}

const NONE: ReadonlySet<string> = new Set();

export function FileList({
  items,
  actionsFor,
  onOpen,
  onPreview,
  onCurrentChange,
  onMoveItems,
  canDrag,
  showOwner = false,
  dateLabel = t("Modified"),
  view = "list",
  sort,
  onSort,
  selected: selectedProp,
  onSelectedChange,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const mobile = useIsMobile();
  const finePointer = useMediaQuery("(pointer: fine)");
  const sorted = useMemo(() => sortItems(items, sort), [items, sort.key, sort.dir]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectable = !!onSelectedChange && !!selectedProp;
  const selected = selectedProp ?? NONE;
  const allSelected = selectable && sorted.length > 0 && sorted.every((i) => selected.has(itemKey(i)));
  const someSelected = selectable && !allSelected && selected.size > 0;
  const selecting = selectable && selected.size > 0;

  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const currentIndex = Math.max(0, currentKey ? sorted.findIndex((i) => itemKey(i) === currentKey) : 0);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [menuItem, setMenuItem] = useState<DriveItem | null>(null); // right-click menu
  const [sheetItem, setSheetItem] = useState<DriveItem | null>(null); // phone actions
  const anchor = useRef(0); // start of a Shift range
  const pendingFocus = useRef<number | null>(null);
  const hadFocus = useRef(false);

  const { start, end, padTop, padBottom, reveal } = useWindowedRange(listRef, sorted.length, sorted.length > WINDOW_FROM, `${view}:${mobile}`);
  const currentRendered = currentIndex >= start && currentIndex < end;
  const rowAt = (i: number) => listRef.current?.querySelector<HTMLElement>(`[data-index="${i}"]`) ?? null;

  useLayoutEffect(() => {
    if (pendingFocus.current !== null) {
      const el = rowAt(pendingFocus.current);
      if (el) {
        pendingFocus.current = null;
        el.focus();
      }
    } else if (hadFocus.current && !currentRendered && document.activeElement === document.body) {
      // The focused row was scrolled out of the rendered range: the list keeps the focus, so arrow keys go on from there.
      listRef.current?.focus({ preventScroll: true });
    }
  });

  const focusRow = (i: number) => {
    if (!sorted.length) return;
    const index = Math.max(0, Math.min(sorted.length - 1, i));
    const el = rowAt(index);
    if (el) return el.focus();
    pendingFocus.current = index;
    reveal(index);
  };

  const setSelected = (change: (next: Set<string>) => void) => {
    if (!selectable) return;
    const next = new Set(selected);
    change(next);
    onSelectedChange(next);
  };
  const toggle = useEvent((index: number, on?: boolean) => {
    const k = itemKey(sorted[index]!);
    anchor.current = index;
    setSelected((s) => void ((on ?? !s.has(k)) ? s.add(k) : s.delete(k)));
  });
  const selectRange = (to: number) =>
    setSelected((s) => {
      const [a, b] = anchor.current < to ? [anchor.current, to] : [to, anchor.current];
      for (const i of sorted.slice(a, b + 1)) s.add(itemKey(i));
    });
  const toggleAll = (on: boolean) => onSelectedChange?.(on ? new Set(sorted.map(itemKey)) : new Set());

  const stableActions = useEvent(actionsFor);
  const openSheet = useEvent((i: DriveItem) => setSheetItem(i));
  const sheetActions = (item: DriveItem): ItemAction[] => {
    const list = actionsFor(item);
    if (!selectable) return list;
    const select: ItemAction = {
      id: "select",
      label: selected.has(itemKey(item)) ? t("Deselect") : t("Select"),
      icon: <CheckSquare aria-hidden />,
      onSelect: () => toggle(sorted.findIndex((i) => itemKey(i) === itemKey(item))),
    };
    return [select, ...list];
  };

  const indexOf = (target: EventTarget | null) => {
    const row = target instanceof Element ? target.closest<HTMLElement>("[data-row]") : null;
    return row && listRef.current?.contains(row) ? Number(row.dataset.index) : -1;
  };
  const longPress = useLongPress(mobile, (target) => {
    const i = indexOf(target);
    if (i >= 0) setSheetItem(sorted[i]!);
  });

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    // Let the checkbox and buttons inside a row handle their own keys.
    if (target !== listRef.current && !target.matches("[data-row]")) return;
    const i = currentIndex;
    const item = sorted[i];
    if (!item) return;
    const run = (id: string) => actionsFor(item).find((a) => a.id === id)?.onSelect();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "a" && selectable) {
      e.preventDefault();
      return toggleAll(true);
    }
    if (e.key === "Escape" && selecting) {
      e.preventDefault();
      return toggleAll(false);
    }
    if (selectable && ((mod && e.key === " ") || (!mod && !e.altKey && e.code === "KeyX"))) {
      e.preventDefault();
      return toggle(i);
    }
    if (mod || e.altKey) return;
    const first = rowAt(start)?.offsetTop;
    let cols = 1;
    if (view === "grid") while (start + cols < end && rowAt(start + cols)?.offsetTop === first) cols++;
    const move = (to: number) => {
      const next = Math.max(0, Math.min(sorted.length - 1, to));
      if (e.shiftKey && selectable) {
        if (!selecting) anchor.current = i;
        selectRange(next);
      }
      focusRow(next);
    };
    const keys: Record<string, () => void> = {
      Enter: () => onOpen(item),
      " ": () => onPreview?.(item),
      ArrowDown: () => move(i + cols),
      ArrowUp: () => move(i - cols),
      ...(view === "grid" ? { ArrowRight: () => move(i + 1), ArrowLeft: () => move(i - 1) } : {}),
      Home: () => move(0),
      End: () => move(sorted.length - 1),
      PageDown: () => move(i + cols * 10),
      PageUp: () => move(i - cols * 10),
      F2: () => run("rename"),
      Delete: () => run("trash"),
    };
    const fn = keys[e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  };

  const onClick = (e: MouseEvent<HTMLElement>) => {
    const i = indexOf(e.target);
    if (i < 0 || (e.target as Element).closest("button:not([data-open])")) return;
    if (selectable && e.shiftKey) return selectRange(i);
    if (selectable && (e.metaKey || e.ctrlKey)) return toggle(i);
    if (mobile && selecting) return toggle(i);
    if ((e.target as Element).closest("[data-open]")) onOpen(sorted[i]!);
  };
  const onDoubleClick = (e: MouseEvent<HTMLElement>) => {
    const i = indexOf(e.target);
    if (i >= 0 && !(e.target as Element).closest("button")) onOpen(sorted[i]!); // the name itself opens on the first click
  };

  const dropFolder = (e: DragEvent) => {
    const dragged = draggedItems();
    const item = sorted[indexOf(e.target)];
    if (!onMoveItems || !dragged || !isInternalDrag(e) || item?.kind !== "folder") return null;
    return dragged.some((d) => itemKey(d) === itemKey(item)) ? null : item;
  };
  const dnd = onMoveItems
    ? {
        onDragStart: (e: DragEvent<HTMLElement>) => {
          const item = sorted[indexOf(e.target)];
          if (!item) return;
          startItemDrag(e, selected.has(itemKey(item)) ? sorted.filter((i) => selected.has(itemKey(i))) : [item]);
        },
        onDragOver: (e: DragEvent<HTMLElement>) => {
          const folder = dropFolder(e);
          setDropKey(folder ? itemKey(folder) : null);
          if (folder) e.preventDefault();
        },
        onDragLeave: (e: DragEvent<HTMLElement>) => {
          if (!listRef.current?.contains(e.relatedTarget as Node | null)) setDropKey(null);
        },
        onDrop: (e: DragEvent<HTMLElement>) => {
          const folder = dropFolder(e);
          setDropKey(null);
          if (!folder) return;
          e.preventDefault();
          onMoveItems(draggedItems()!, folder.id);
          endItemDrag();
        },
        onDragEnd: () => {
          setDropKey(null);
          endItemDrag();
        },
      }
    : {};

  const list = (
    <div
      ref={listRef}
      role="list"
      aria-label={t("Files and folders")}
      tabIndex={currentRendered ? -1 : 0}
      className={cn(
        "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        view === "grid" && "grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))]",
      )}
      style={{ paddingTop: padTop || undefined, paddingBottom: padBottom || undefined }}
      onFocus={(e) => {
        hadFocus.current = true;
        const i = indexOf(e.target);
        if (i < 0) return;
        const item = sorted[i]!;
        setCurrentKey(itemKey(item));
        onCurrentChange?.(item);
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !listRef.current?.contains(e.relatedTarget as Node)) hadFocus.current = false;
      }}
      onKeyDown={onKeyDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      {...longPress}
      {...dnd}
    >
      {sorted.slice(start, end).map((item, n) => {
        const index = start + n;
        const k = itemKey(item);
        return (
          <Row
            key={k}
            item={item}
            index={index}
            total={sorted.length}
            view={view}
            selected={selected.has(k)}
            current={index === currentIndex}
            dropTarget={dropKey === k}
            selectable={selectable}
            showCheckbox={!mobile || selecting}
            showOwner={showOwner}
            draggable={finePointer && !!onMoveItems && (canDrag?.(item) ?? true)}
            mobile={mobile}
            actionsFor={stableActions}
            onToggle={toggle}
            onMenu={openSheet}
          />
        );
      })}
    </div>
  );

  const selectAll = selectable ? (
    <Checkbox checked={allSelected ? true : someSelected ? "indeterminate" : false} onCheckedChange={(v) => toggleAll(v === true)} aria-label={t("Select all")} />
  ) : null;

  return (
    <div className={view === "grid" ? "px-4 pt-3 md:px-5" : "px-1 md:px-3"}>
      {view === "list" ? (
        <div
          className={cn(
            "hidden items-center gap-3 border-b py-1 pr-1 pl-3 text-xs font-medium text-muted-foreground md:grid",
            showOwner
              ? "md:grid-cols-[1.25rem_minmax(0,1fr)_8.5rem_5rem_2.25rem] lg:grid-cols-[1.25rem_minmax(0,1fr)_9rem_8.5rem_5rem_2.25rem]"
              : "md:grid-cols-[1.25rem_minmax(0,1fr)_8.5rem_5rem_2.25rem]",
          )}
        >
          <span className="flex justify-center">{selectAll}</span>
          <SortHeader k="name" sort={sort} onSort={onSort} className="justify-self-start">{t("Name")}</SortHeader>
          {showOwner ? <span className="hidden lg:block">{t("Owner")}</span> : null}
          <SortHeader k="updated" sort={sort} onSort={onSort} className="justify-self-start">{dateLabel}</SortHeader>
          <SortHeader k="size" sort={sort} onSort={onSort} className="justify-self-end">{t("Size")}</SortHeader>
          <span />
        </div>
      ) : null}
      {mobile ? (
        <>
          {list}
          <ActionsSheet item={sheetItem} actions={sheetItem ? sheetActions(sheetItem) : []} onClose={() => setSheetItem(null)} />
        </>
      ) : (
        // One menu for the whole list; the row under the pointer decides its content.
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              onPointerDownCapture={(e) => setMenuItem(sorted[indexOf(e.target)] ?? null)}
              onContextMenuCapture={(e) => {
                const item = sorted[indexOf(e.target)];
                if (item) setMenuItem(item);
                else e.stopPropagation(); // empty space keeps the browser's menu
              }}
            >
              {list}
            </div>
          </ContextMenuTrigger>
          {menuItem ? (
            <ContextMenuContent className="w-56">
              {actionsFor(menuItem).map((a) => (
                <div key={a.id}>
                  {a.separatorBefore ? <ContextMenuSeparator /> : null}
                  <ContextMenuItem variant={a.destructive ? "destructive" : "default"} onSelect={a.onSelect}>
                    {a.icon}
                    {a.label}
                    {a.shortcut ? <ContextMenuShortcut>{a.shortcut}</ContextMenuShortcut> : null}
                  </ContextMenuItem>
                </div>
              ))}
            </ContextMenuContent>
          ) : null}
        </ContextMenu>
      )}
    </div>
  );
}
