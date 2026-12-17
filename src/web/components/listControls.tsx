import { ArrowDownUp, Info, LayoutGrid, List, ListFilter, MoreVertical, X } from "lucide-react";
import { useSearchParams } from "react-router";
import type { DriveItem } from "@shared/types";
import { fileCategory, type FileCategory } from "@/components/FileIcon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { t, type MessageKey } from "@/i18n";
import type { SortKey, SortState, ViewMode } from "./FileList";

/** Kept while moving between folders. The type filter is not: it belongs to the folder on screen. */
const LIST_PARAMS = ["view", "sort", "dir", "info"] as const;

export type TypeFilter = "all" | "folder" | FileCategory;
const TYPE_LABEL: Record<TypeFilter, MessageKey> = {
  all: "All types",
  folder: "Folders",
  document: "Documents",
  image: "Images",
  video: "Videos",
  audio: "Audio",
  other: "Other files",
};
const TYPES = Object.keys(TYPE_LABEL) as TypeFilter[];

export function filterByType<T extends DriveItem>(items: T[], type: TypeFilter): T[] {
  if (type === "all") return items;
  return items.filter((i) => (i.kind === "folder" ? type === "folder" : fileCategory(i) === type));
}

/** Append the current list params to an in-app path so navigation keeps them. */
export function withListParams(path: string, current: URLSearchParams): string {
  const keep = new URLSearchParams();
  for (const k of LIST_PARAMS) {
    const v = current.get(k);
    if (v) keep.set(k, v);
  }
  const q = keep.toString();
  return q ? `${path}${path.includes("?") ? "&" : "?"}${q}` : path;
}

/** Sort, view, filter and the details panel live in the URL (?sort=name&dir=asc&view=grid), not in storage. */
export function useListView(defaultSort: SortState = { key: "name", dir: "asc" }) {
  const [params, setParams] = useSearchParams();
  const view: ViewMode = params.get("view") === "grid" ? "grid" : "list";
  const key = params.get("sort");
  const sort: SortState =
    key === "name" || key === "updated" || key === "size" ? { key, dir: params.get("dir") === "desc" ? "desc" : "asc" } : defaultSort;
  const rawType = params.get("type") as TypeFilter | null;
  const type: TypeFilter = rawType && TYPES.includes(rawType) ? rawType : "all";

  const update = (patch: Record<string, string | null>) =>
    setParams(
      (cur) => {
        const next = new URLSearchParams(cur);
        for (const [k, v] of Object.entries(patch)) (v === null ? next.delete(k) : next.set(k, v));
        return next;
      },
      { replace: true },
    );

  return {
    view,
    setView: (v: ViewMode) => update({ view: v === "grid" ? "grid" : null }),
    sort,
    setSort: (s: SortState) => update({ sort: s.key, dir: s.dir }),
    onSort: (k: SortKey) =>
      update({ sort: k, dir: sort.key === k ? (sort.dir === "asc" ? "desc" : "asc") : k === "name" ? "asc" : "desc" }),
    type,
    setType: (v: TypeFilter) => update({ type: v === "all" ? null : v }),
    info: params.get("info") === "1",
    setInfo: (on: boolean) => update({ info: on ? "1" : null }),
  };
}
export type ListView = ReturnType<typeof useListView>;

function SortItems({ sort, setSort, dateLabel }: { sort: SortState; setSort: (s: SortState) => void; dateLabel: string }) {
  const options: [string, string][] = [
    ["name:asc", t("Name (A–Z)")],
    ["name:desc", t("Name (Z–A)")],
    ["updated:desc", t("{date}, newest first", { date: dateLabel })],
    ["updated:asc", t("{date}, oldest first", { date: dateLabel })],
    ["size:desc", t("Largest first")],
    ["size:asc", t("Smallest first")],
  ];
  return (
    <DropdownMenuRadioGroup
      value={`${sort.key}:${sort.dir}`}
      onValueChange={(v) => {
        const [key, dir] = v.split(":") as [SortKey, SortState["dir"]];
        setSort({ key, dir });
      }}
    >
      {options.map(([v, label]) => (
        <DropdownMenuRadioItem key={v} value={v}>
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

function TypeItems({ type, setType }: { type: TypeFilter; setType: (v: TypeFilter) => void }) {
  return (
    <DropdownMenuRadioGroup value={type} onValueChange={(v) => setType(v as TypeFilter)}>
      {TYPES.map((v) => (
        <DropdownMenuRadioItem key={v} value={v}>
          {t(TYPE_LABEL[v])}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

export function FilterMenu({ type, setType }: Pick<ListView, "type" | "setType">) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" className={cn("tap-target", type !== "all" && "bg-selected hover:bg-selected")} aria-label={t("Filter by type: {type}", { type: t(TYPE_LABEL[type]) })}>
          <ListFilter /> {t(TYPE_LABEL[type])}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <TypeItems type={type} setType={setType} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SortMenu({ sort, setSort, dateLabel }: Pick<ListView, "sort" | "setSort"> & { dateLabel: string }) {
  const label = sort.key === "name" ? t("Name") : sort.key === "size" ? t("Size") : dateLabel;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" className="tap-target" aria-label={t("Sort: {label}", { label })}>
          <ArrowDownUp /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <SortItems sort={sort} setSort={setSort} dateLabel={dateLabel} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ViewToggle({ view, setView }: { view: ViewMode; setView: (v: ViewMode) => void }) {
  return (
    <div className="flex rounded-md border bg-card p-0.5" role="group" aria-label={t("View")}>
      {(
        [
          ["list", List, t("List view")],
          ["grid", LayoutGrid, t("Grid view")],
        ] as const
      ).map(([v, Icon, label]) => (
        <Tooltip key={v}>
          <TooltipTrigger asChild>
            <Button
              size="icon-sm"
              className="tap-target h-7 w-8 rounded-sm"
              variant={view === v ? "secondary" : "ghost"}
              aria-label={label}
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              <Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

export function InfoToggle({ info, setInfo }: Pick<ListView, "info" | "setInfo">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon-sm" className="tap-target" variant={info ? "secondary" : "ghost"} aria-label={t("Details")} aria-pressed={info} onClick={() => setInfo(!info)}>
          <Info />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t("Details")}</TooltipContent>
    </Tooltip>
  );
}

/** Phones: view, sort and filter in one overflow menu. */
export function ListOptionsMenu({ list, dateLabel, onSelectAll }: { list: ListView; dateLabel: string; onSelectAll?: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="tap-target" aria-label={t("List options")}>
          <MoreVertical />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70dvh] w-60 overflow-y-auto">
        {onSelectAll ? (
          <>
            <DropdownMenuItem onSelect={onSelectAll}>{t("Select all")}</DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuLabel>{t("View")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={list.view} onValueChange={(v) => list.setView(v as ViewMode)}>
          <DropdownMenuRadioItem value="list">{t("List view")}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="grid">{t("Grid view")}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("Sort")}</DropdownMenuLabel>
        <SortItems sort={list.sort} setSort={list.setSort} dateLabel={dateLabel} />
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("Type")}</DropdownMenuLabel>
        <TypeItems type={list.type} setType={list.setType} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Phones have no visible filter button, so an active filter gets a removable chip. */
export function ActiveFilterChip({ type, setType }: Pick<ListView, "type" | "setType">) {
  if (type === "all") return null;
  return (
    <div className="px-4 pt-2 md:hidden">
      <Button size="sm" variant="secondary" className="tap-target bg-selected hover:bg-selected" aria-label={t("Clear filter: {type}", { type: t(TYPE_LABEL[type]) })} onClick={() => setType("all")}>
        {t(TYPE_LABEL[type])} <X />
      </Button>
    </div>
  );
}
