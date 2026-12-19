import { Download, Eye, Info, Share2, X } from "lucide-react";
import type { ReactNode } from "react";
import type { DriveItem, FileItem } from "@shared/types";
import { fileCategory, ItemIcon, type FileCategory } from "@/components/FileIcon";
import { SaveToPhotosButton } from "@/components/SaveToPhotos";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-mobile";
import { formatBytes, formatDate } from "@/lib/utils";
import { t, type MessageKey } from "@/i18n";

export const CATEGORY_LABEL: Record<FileCategory, MessageKey> = { image: "Image", video: "Video", audio: "Audio", document: "Document", other: "Other file" };

interface Actions {
  onPreview?: (f: DriveItem) => void;
  onShare?: (f: FileItem) => void;
  onDownload?: (f: FileItem) => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

function Body({ items, trash, onPreview, onShare, onDownload }: { items: DriveItem[]; trash: boolean } & Actions) {
  if (!items.length)
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-muted-foreground">
        <Info className="size-5" aria-hidden />
        {t("Select a file or folder to see its details.")}
      </div>
    );
  if (items.length > 1) {
    const files = items.filter((i): i is FileItem => i.kind === "file");
    return (
      <dl className="grid gap-3 p-4">
        <Field label={t("Selected")}>{t("{n} items", { n: items.length })}</Field>
        <Field label={t("Files")}>{files.length}</Field>
        <Field label={t("Folders")}>{items.length - files.length}</Field>
        <Field label={t("Size of selected files")}>{formatBytes(files.reduce((n, f) => n + f.size, 0))}</Field>
      </dl>
    );
  }
  const item = items[0]!;
  const sharing =
    item.kind === "file"
      ? [
          item.hasPublicLink ? t("Anyone with the link") : null,
          item.sharedWithCount > 0 ? t("Shared with {sharedWithCount}", { sharedWithCount: item.sharedWithCount }) : null,
        ].filter(Boolean)
      : [];
  return (
    <div className="grid gap-4 p-4">
      <div className="flex items-start gap-3">
        <ItemIcon item={item} className="size-7 shrink-0 stroke-[1.5]" />
        <p className="min-w-0 text-sm font-medium break-words">{item.name}</p>
      </div>
      {item.kind === "file" && !trash ? (
        <div className="flex flex-wrap gap-2">
          {item.inline ? (
            <Button size="sm" variant="outline" className="tap-target" onClick={() => onPreview?.(item)}>
              <Eye /> {t("Preview")}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" className="tap-target" onClick={() => onDownload?.(item)}>
            <Download /> {t("Download")}
          </Button>
          <SaveToPhotosButton key={item.id} file={item} label />
          {item.isOwner ? (
            <Button size="sm" variant="outline" className="tap-target" onClick={() => onShare?.(item)}>
              <Share2 /> {t("Share")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <dl className="grid gap-3">
        <Field label={t("Type")}>{item.kind === "folder" ? t("Folder") : t(CATEGORY_LABEL[fileCategory(item)])}</Field>
        {item.kind === "file" ? <Field label={t("Size")}>{formatBytes(item.size)}</Field> : null}
        {item.trashedAt ? <Field label={t("Trashed")}>{formatDate(item.trashedAt)}</Field> : null}
        <Field label={t("Modified")}>{formatDate(item.updatedAt)}</Field>
        <Field label={t("Created")}>{formatDate(item.createdAt)}</Field>
        {item.kind === "file" ? (
          <>
            <Field label={t("Owner")}>{item.isOwner ? t("me") : (item.owner.name ?? item.owner.email)}</Field>
            {item.isOwner ? <Field label={t("Sharing")}>{sharing.length ? sharing.join(" · ") : t("Private")}</Field> : null}
          </>
        ) : null}
      </dl>
    </div>
  );
}

/** File information: a column beside the list on wide screens, a sheet elsewhere. Uses data the list already has. */
export function DetailsPanel({ open, items, trash, onClose, ...actions }: { open: boolean; items: DriveItem[]; trash: boolean; onClose: () => void } & Actions) {
  const wide = useMediaQuery("(min-width: 1024px)");
  const tablet = useMediaQuery("(min-width: 768px)");
  if (wide)
    return open ? (
      <aside
        aria-label={t("Details")}
        className="sticky top-[6.5rem] max-h-[calc(100dvh-6.5rem)] w-72 shrink-0 animate-in self-start overflow-y-auto border-l duration-[var(--motion-base)] fade-in-0 slide-in-from-right-4"
      >
        <div className="flex h-10 items-center justify-between border-b pr-1 pl-4">
          <h2 className="text-sm font-semibold">{t("Details")}</h2>
          <Button size="icon-sm" variant="ghost" aria-label={t("Close details")} onClick={onClose}>
            <X />
          </Button>
        </div>
        <Body items={items} trash={trash} {...actions} />
      </aside>
    ) : null;
  // Opening another overlay from here closes the sheet first.
  const closing = <T,>(fn?: (x: T) => void) => fn && ((x: T) => (onClose(), fn(x)));
  return (
    // Phones have no details button, so without an item there is nothing to show.
    <Sheet open={open && (tablet || items.length > 0)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={tablet ? "right" : "bottom"} className="gap-0">
        <SheetHeader className="pb-0">
          <SheetTitle>{t("Details")}</SheetTitle>
          <SheetDescription className="sr-only">{t("File information")}</SheetDescription>
        </SheetHeader>
        <Body items={items} trash={trash} onPreview={closing(actions.onPreview)} onShare={closing(actions.onShare)} onDownload={closing(actions.onDownload)} />
      </SheetContent>
    </Sheet>
  );
}
