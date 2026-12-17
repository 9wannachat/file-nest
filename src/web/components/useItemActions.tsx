import { Download, Eye, FolderInput, Info, Pencil, RotateCcw, Share2, Trash2, X, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import type { DriveItem, FileItem } from "@shared/types";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/api";
import { itemKey, type ItemAction } from "./FileList";
import { withListParams } from "./listControls";
import { USAGE_CHANGED_EVENT } from "@/auth";
import { ConfirmDialog, MoveDialog, NameDialog } from "./dialogs";
import { PreviewViewer } from "./PreviewViewer";
import { ShareDialog } from "./ShareDialog";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

export type ListMode = "drive" | "shared" | "trash" | "search";

const path = (i: DriveItem) => (i.kind === "folder" ? `/api/folders/${i.id}` : `/api/files/${i.id}`);
const BULK = "tap-target max-md:h-12 max-md:flex-col max-md:gap-0.5 max-md:px-3 max-md:text-xs";
export const owned = (i: DriveItem) => i.kind === "folder" || i.isOwner;

function download(file: FileItem) {
  const a = document.createElement("a");
  a.href = `/api/files/${file.id}/download`;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Run with at most `limit` requests in flight. */
async function settleLimited<T>(items: T[], fn: (i: T) => Promise<unknown>, limit = 6): Promise<PromiseSettledResult<unknown>[]> {
  const out: PromiseSettledResult<unknown>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: "fulfilled", value: await fn(items[i]!) };
      } catch (reason) {
        out[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Drop items whose parent folder is also selected (the parent operation already covers them). */
function withoutCoveredChildren(items: DriveItem[]): DriveItem[] {
  const folders = new Set(items.filter((i) => i.kind === "folder").map((i) => i.id));
  return items.filter((i) => {
    const parent = i.kind === "folder" ? i.parentId : i.folderId;
    return !(parent && folders.has(parent));
  });
}

async function runAll(items: DriveItem[], fn: (i: DriveItem) => Promise<unknown>, verb: string) {
  const results = await settleLimited(withoutCoveredChildren(items), fn);
  const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  const ok = results.length - failed.length;
  if (ok) toast.success(t(ok > 1 ? "{verb} {n} items" : "{verb} {n} item", { verb, n: ok }));
  if (failed.length) toast.error(t("{n} item(s) failed: {error}", { n: failed.length, error: errorMessage(failed[0]!.reason) }));
}

/**
 * Actions, dialogs and multi-select for a list. `items` lets `?preview=<fileId>`
 * (used by the command palette) open the preview for an item in the list.
 */
export function useItemActions(
  mode: ListMode,
  reload: () => void,
  items: DriveItem[] = [],
  loaded = true,
  /** Adds a "Details" action. */
  onDetails?: (item: DriveItem) => void,
) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [rename, setRename] = useState<DriveItem | null>(null);
  const [move, setMove] = useState<DriveItem[] | null>(null);
  const [share, setShare] = useState<FileItem | null>(null);
  const [preview, setPreview] = useState<FileItem | null>(null);
  const [purge, setPurge] = useState<DriveItem[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  // Deep link: ?preview=<fileId> (command palette). The param drives the dialog,
  // so browser Back closes it too.
  const previewParam = mode === "trash" ? null : params.get("preview");
  const fromParam = previewParam ? (items.find((i): i is FileItem => i.kind === "file" && i.id === previewParam) ?? null) : null;
  const dropPreviewParam = () => {
    const next = new URLSearchParams(params);
    next.delete("preview");
    setParams(next, { replace: true });
  };
  useEffect(() => {
    if (previewParam && loaded && !fromParam) {
      toast.error(t("That file isn’t in this list any more."));
      dropPreviewParam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewParam, loaded, fromParam]);
  const shownPreview = fromParam ?? preview;
  const closePreview = () => {
    setPreview(null);
    if (previewParam) dropPreviewParam();
  };

  // Drop selections that no longer exist after a reload.
  useEffect(() => {
    setSelected((cur) => {
      if (!cur.size) return cur;
      const live = new Set(items.map(itemKey));
      const next = new Set([...cur].filter((k) => live.has(k)));
      return next.size === cur.size ? cur : next;
    });
  }, [items]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      reload();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const open = (item: DriveItem) => {
    if (mode === "trash") return;
    if (item.kind === "folder") navigate(withListParams(`/folders/${item.id}`, params));
    else setPreview(item);
  };

  const openPreview = (item: DriveItem) => {
    if (mode !== "trash" && item.kind === "file") setPreview(item);
  };
  const details = (item: DriveItem): ItemAction[] =>
    onDetails ? [{ id: "details", label: t("Details"), icon: <Info />, onSelect: () => onDetails(item) }] : [];

  const actionsFor = (item: DriveItem): ItemAction[] => {
    if (mode === "trash") {
      return [
        { id: "restore", label: t("Restore"), icon: <RotateCcw />, onSelect: () => void act(() => api(`${path(item)}/restore`, { method: "POST" }), t("Restored “{name}”", { name: item.name })) },
        ...details(item),
        { id: "purge", label: t("Delete forever"), icon: <XCircle />, destructive: true, separatorBefore: true, onSelect: () => setPurge([item]) },
      ];
    }
    const list: ItemAction[] = [];
    if (item.kind === "file") {
      list.push({ id: "preview", label: t("Preview"), icon: <Eye />, shortcut: t("Space"), onSelect: () => setPreview(item) });
      list.push({ id: "download", label: t("Download"), icon: <Download />, onSelect: () => download(item) });
      if (owned(item)) list.push({ id: "share", label: t("Share"), icon: <Share2 />, onSelect: () => setShare(item) });
    }
    if (!owned(item)) list.push(...details(item));
    if (owned(item)) {
      list.push({ id: "rename", label: t("Rename"), icon: <Pencil />, shortcut: "F2", onSelect: () => setRename(item), separatorBefore: item.kind === "file" });
      list.push({ id: "move", label: t("Move to…"), icon: <FolderInput />, onSelect: () => setMove([item]) });
      list.push(...details(item));
      list.push({
        id: "trash",
        label: t("Move to trash"),
        icon: <Trash2 />,
        destructive: true,
        separatorBefore: true,
        shortcut: "Del",
        onSelect: () => void act(() => api(`${path(item)}/trash`, { method: "POST" }), t("Moved “{name}” to trash", { name: item.name })),
      });
    }
    return list;
  };

  const moveTo = async (list: DriveItem[], dest: string | null) => {
    const patch = (it: DriveItem) => api(path(it), { method: "PATCH", body: it.kind === "folder" ? { parentId: dest } : { folderId: dest } });
    if (list.length === 1) {
      await patch(list[0]!);
      toast.success(t("Moved “{name}”", { name: list[0]!.name }));
    } else {
      await runAll(list, patch, t("Moved"));
      clear();
    }
    reload();
  };
  /** Drag and drop: skips items that are already in the target folder. */
  const dropItems = (list: DriveItem[], dest: string | null) => {
    const moving = list.filter((i) => owned(i) && (i.kind === "folder" ? i.parentId : i.folderId) !== dest);
    if (moving.length) void moveTo(moving, dest).catch((e) => toast.error(errorMessage(e)));
  };

  const selectedItems = items.filter((i) => selected.has(itemKey(i)));
  const canSelect = mode !== "shared";
  const clear = () => setSelected(new Set());
  const bulk = async (fn: (i: DriveItem) => Promise<unknown>, verb: string) => {
    setBusy(true);
    try {
      await runAll(selectedItems, fn, verb);
      clear();
      reload();
    } finally {
      setBusy(false);
    }
  };

  const bulkBar =
    canSelect && selectedItems.length ? (
      // Phones: takes the place of the bottom navigation. Larger screens: floating toolbar.
      <div
        role="toolbar"
        data-selection-bar
        aria-label={t("Selection actions")}
        className="glass-strong fixed inset-x-0 bottom-0 z-selection flex h-(--nav-h) animate-in items-center gap-1 border-t px-2 pb-[env(safe-area-inset-bottom)] duration-[var(--motion-base)] fade-in-0 slide-in-from-bottom-4 md:inset-x-auto md:bottom-5 md:left-1/2 md:h-auto md:-translate-x-1/2 md:rounded-xl md:border md:p-1.5 md:shadow-lg"
      >
        <Button size="icon" variant="ghost" className="tap-target" aria-label={t("Clear selection")} onClick={clear}>
          <X />
        </Button>
        <span className="mr-auto min-w-0 truncate pr-2 text-sm font-medium whitespace-nowrap tabular-nums md:pr-4" aria-live="polite">
          {t("{n} selected", { n: selectedItems.length })}
        </span>
        {mode === "trash" ? (
          <>
            <Button variant="ghost" className={BULK} disabled={busy} onClick={() => void bulk((i) => api(`${path(i)}/restore`, { method: "POST" }), t("Restored"))}>
              <RotateCcw /> {t("Restore")}
            </Button>
            <Button variant="ghost" className={cn(BULK, "text-destructive hover:text-destructive")} disabled={busy} onClick={() => setPurge(selectedItems)}>
              <XCircle /> {t("Delete forever")}
            </Button>
          </>
        ) : selectedItems.every(owned) ? (
          <>
            <Button variant="ghost" className={BULK} disabled={busy} onClick={() => setMove(selectedItems)}>
              <FolderInput /> {t("Move")}
            </Button>
            <Button
              variant="ghost"
              className={cn(BULK, "text-destructive hover:text-destructive")}
              disabled={busy}
              onClick={() => void bulk((i) => api(`${path(i)}/trash`, { method: "POST" }), t("Moved to trash"))}
            >
              <Trash2 /> {t("Trash")}
            </Button>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">{t("Some selected items are shared with you and can’t be changed.")}</span>
        )}
      </div>
    ) : null;

  const dialogs = (
    <>
      <NameDialog
        open={!!rename}
        title={t(rename?.kind === "folder" ? "Rename folder" : "Rename file")}
        initial={rename?.name ?? ""}
        submitLabel={t("Rename")}
        onClose={() => setRename(null)}
        onSubmit={async (name) => {
          await api(path(rename!), { method: "PATCH", body: { name } });
          reload();
        }}
      />
      <MoveDialog
        open={!!move}
        itemName={move && move.length > 1 ? t("{n} items", { n: move.length }) : (move?.[0]?.name ?? "")}
        excludeFolderIds={(move ?? []).filter((i) => i.kind === "folder").map((i) => i.id)}
        onClose={() => setMove(null)}
        onMove={(dest) => moveTo(move ?? [], dest)}
      />
      {/* Remounted per file: a late response for one file must not show up under another. */}
      <ShareDialog key={share?.id ?? "none"} file={share} onClose={() => setShare(null)} onChanged={reload} />
      <PreviewViewer file={shownPreview} onClose={closePreview} onShare={setShare} />
      <ConfirmDialog
        open={!!purge}
        title={t("Delete forever?")}
        body={
          purge && purge.length > 1
            ? t("{length} items will be permanently deleted. This cannot be undone.", { length: purge.length })
            : t(purge?.[0]?.kind === "folder" ? "“{name}” and everything in it will be permanently deleted. This cannot be undone." : "“{name}” will be permanently deleted. This cannot be undone.", { name: purge?.[0]?.name ?? "" })
        }
        confirmLabel={t("Delete forever")}
        destructive
        onClose={() => setPurge(null)}
        onConfirm={async () => {
          await runAll(purge ?? [], (i) => api(path(i), { method: "DELETE" }), t("Deleted"));
          clear();
          reload();
          window.dispatchEvent(new Event(USAGE_CHANGED_EVENT));
        }}
      />
    </>
  );

  return {
    actionsFor,
    open,
    preview: openPreview,
    share: setShare,
    download,
    dropItems,
    selectedItems,
    dialogs,
    bulkBar,
    selection: canSelect ? { selected, onSelectedChange: setSelected } : {},
  };
}
