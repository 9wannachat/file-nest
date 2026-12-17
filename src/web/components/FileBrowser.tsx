import { ListFilter } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { DriveItem } from "@shared/types";
import { DetailsPanel } from "@/components/DetailsPanel";
import { FileList, itemKey, type SortState } from "@/components/FileList";
import { ActiveFilterChip, FilterMenu, filterByType, InfoToggle, ListOptionsMenu, SortMenu, useListView, ViewToggle } from "@/components/listControls";
import { EmptyState, ListSkeleton, LoadError } from "@/components/states";
import { TopBar, type Crumb } from "@/components/TopBar";
import { owned, useItemActions, type ListMode } from "@/components/useItemActions";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import type { ApiError } from "@/lib/api";
import { useEvent } from "@/lib/hooks";

/** Everything the Drive, Shared, Trash and Search pages have in common. */
export function FileBrowser({
  mode,
  title,
  crumbs,
  description,
  items: all,
  loading,
  error,
  failure,
  reload,
  empty,
  showOwner,
  dateLabel = t("Modified"),
  defaultSort,
  action,
  mobileAction,
  footer,
}: {
  mode: ListMode;
  title: string;
  crumbs?: Crumb[];
  description?: string;
  /** null = not loaded yet. */
  items: DriveItem[] | null;
  loading: boolean;
  error: string | null;
  failure: ApiError | null;
  reload: () => void;
  empty: ReactNode;
  showOwner?: boolean;
  dateLabel?: string;
  defaultSort?: SortState;
  /** Main action at the end of the toolbar (tablet and desktop). */
  action?: ReactNode;
  /** Extra button in the phone header. */
  mobileAction?: ReactNode;
  footer?: ReactNode;
}) {
  const list = useListView(defaultSort);
  const items = useMemo(() => filterByType(all ?? [], list.type), [all, list.type]);
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const showDetails = (item: DriveItem) => {
    setCurrentKey(itemKey(item));
    list.setInfo(true);
  };
  const actions = useItemActions(mode, reload, items, !!all, showDetails);
  const { selection, selectedItems } = actions;
  const onCurrentChange = useEvent((i: DriveItem) => setCurrentKey(itemKey(i)));
  const onDrop = mode === "drive" ? actions.dropItems : undefined;
  const current = items.find((i) => itemKey(i) === currentKey);
  const { onSelectedChange } = selection;

  return (
    <>
      <TopBar
        title={title}
        crumbs={crumbs}
        onDropItems={onDrop}
        actions={
          <>
            {mobileAction}
            <ListOptionsMenu
              list={list}
              dateLabel={dateLabel}
              onSelectAll={onSelectedChange && items.length ? () => onSelectedChange(new Set(items.map(itemKey))) : undefined}
            />
          </>
        }
      >
        <div className="hidden h-11 items-center gap-1 border-t border-border/60 px-4 md:flex">
          <FilterMenu type={list.type} setType={list.setType} />
          <SortMenu sort={list.sort} setSort={list.setSort} dateLabel={dateLabel} />
          <div className="ml-auto flex items-center gap-2">
            <InfoToggle info={list.info} setInfo={list.setInfo} />
            <ViewToggle view={list.view} setView={list.setView} />
            {action}
          </div>
        </div>
      </TopBar>
      <div className="flex">
        <div className="page-end min-w-0 flex-1" aria-busy={loading}>
          <ActiveFilterChip type={list.type} setType={list.setType} />
          {description ? <p className="px-4 pt-3 text-sm text-muted-foreground md:px-6">{description}</p> : null}
          {error ? <LoadError failure={failure} message={error} onRetry={reload} /> : null}
          {loading && !all ? <ListSkeleton grid={list.view === "grid"} /> : null}
          {all && !all.length ? empty : null}
          {all?.length && !items.length ? (
            <EmptyState icon={<ListFilter />} title={t("Nothing of this type here")}>
              <Button variant="outline" onClick={() => list.setType("all")}>
                {t("Show all types")}
              </Button>
            </EmptyState>
          ) : null}
          {items.length ? (
            <FileList
              items={items}
              actionsFor={actions.actionsFor}
              onOpen={actions.open}
              onPreview={actions.preview}
              onCurrentChange={onCurrentChange}
              onMoveItems={onDrop}
              canDrag={owned}
              showOwner={showOwner}
              dateLabel={dateLabel}
              view={list.view}
              sort={list.sort}
              onSort={list.onSort}
              {...selection}
            />
          ) : null}
          {footer}
        </div>
        <DetailsPanel
          open={list.info}
          items={selectedItems.length ? selectedItems : current ? [current] : []}
          trash={mode === "trash"}
          onClose={() => list.setInfo(false)}
          onPreview={actions.preview}
          onShare={actions.share}
          onDownload={actions.download}
        />
      </div>
      {actions.bulkBar}
      {actions.dialogs}
    </>
  );
}
