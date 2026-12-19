import { Download, FileQuestion, Share2, TriangleAlert, WifiOff, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { FileItem } from "@shared/types";
import { fileIcon } from "@/components/FileIcon";
import { Spinner } from "@/components/states";
import { useSwipeDown } from "@/components/SwipeHandle";
import { SaveToPhotosButton } from "@/components/SaveToPhotos";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useOnline } from "@/lib/hooks";
import { cn, formatBytes, formatDate } from "@/lib/utils";
import { t } from "@/i18n";

function Message({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div role="status" className="m-auto flex max-w-sm flex-col items-center gap-2 p-6 text-center [&>svg]:size-8 [&>svg]:text-muted-foreground">
      {icon}
      <p className="text-base font-semibold">{title}</p>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

/** The file itself. Streams from /api/files/:id/preview (same origin only). Remounted per file. */
function Stage({ file }: { file: FileItem }) {
  const online = useOnline();
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const src = `/api/files/${file.id}/preview`;
  const ct = file.contentType;
  const media = /^(image|video|audio)\//.test(ct);

  // An <iframe> never reports HTTP errors, so ask first; media elements report their own.
  useEffect(() => {
    if (!file.inline || media) return;
    const ctrl = new AbortController();
    fetch(src, { method: "HEAD", credentials: "same-origin", cache: "no-store", signal: ctrl.signal })
      .then((r) => setState(r.ok ? "ready" : "failed"))
      .catch(() => {
        if (!ctrl.signal.aborted) setState("failed");
      });
    return () => ctrl.abort();
  }, [file.inline, media, src]);

  if (!file.inline)
    return (
      <Message icon={<FileQuestion aria-hidden />} title={t("No preview for this file type")}>
        {t("Download the file to open it on your device.")}
      </Message>
    );
  if (state === "failed")
    return online ? (
      <Message icon={<TriangleAlert aria-hidden />} title={t("Preview couldn’t be loaded")}>
        {t("The storage may be unavailable, or the browser can’t show this file. Try downloading it.")}
      </Message>
    ) : (
      <Message icon={<WifiOff aria-hidden />} title={t("You’re offline")}>
        {t("Connect to the internet to preview files.")}
      </Message>
    );

  const ready = () => setState("ready");
  const failed = () => setState("failed");
  const hide = state === "loading" && "invisible";
  return (
    <>
      {state === "loading" ? <Spinner className="absolute inset-0 m-auto size-fit" label={t("Loading preview")} /> : null}
      {ct.startsWith("image/") ? (
        <img src={src} alt={file.name} draggable={false} onLoad={ready} onError={failed} className={cn("m-auto max-h-full max-w-full object-contain", hide)} />
      ) : ct.startsWith("video/") ? (
        <video src={src} controls playsInline preload="metadata" onLoadedMetadata={ready} onError={failed} className={cn("m-auto max-h-full max-w-full", hide)} />
      ) : ct.startsWith("audio/") ? (
        <div className={cn("m-auto flex w-full max-w-lg flex-col items-center gap-6 p-6", hide)}>
          {fileIcon(file, "size-14 stroke-[1.25]")}
          <audio src={src} controls preload="metadata" onLoadedMetadata={ready} onError={failed} className="w-full" />
        </div>
      ) : state === "ready" ? (
        // The file decides its own colors, so it gets the browser's plain light page.
        <iframe src={src} title={file.name} className="size-full border-0 bg-[Canvas] [color-scheme:light]" />
      ) : null}
    </>
  );
}

/** Full-screen on phones, near full-screen elsewhere. Close: button, Escape, Space, or swipe down on the header or stage. */
export function PreviewViewer({ file, onClose, onShare }: { file: FileItem | null; onClose: () => void; onShare?: (f: FileItem) => void }) {
  const content = useRef<HTMLDivElement>(null);
  const swipe = useSwipeDown(() => content.current, onClose);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== " " || (e.target as HTMLElement).closest("button, a, video, audio")) return;
    e.preventDefault();
    onClose();
  };
  const swipeable = file?.contentType.startsWith("image/") ? swipe : {};
  return (
    <Dialog open={!!file} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        ref={content}
        placement="custom"
        showCloseButton={false}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(e) => {
          e.preventDefault(); // focus the viewer, so Space closes it again instead of pressing a button
          content.current?.focus();
        }}
        className="inset-0 flex flex-col gap-0 overflow-hidden border-0 p-0 pt-[env(safe-area-inset-top)] data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 md:inset-6 md:rounded-xl md:border lg:inset-x-[8vw] lg:inset-y-8"
      >
        {file ? (
          <>
            <header {...swipe} className="flex h-14 shrink-0 touch-none items-center gap-1 border-b pr-1 pl-4 md:pr-2">
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate text-sm">{file.name}</DialogTitle>
                <DialogDescription className="truncate text-xs">
                  {formatBytes(file.size)} · {formatDate(file.updatedAt)}
                </DialogDescription>
              </div>
              {onShare && file.isOwner ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="tap-target"
                  aria-label={t("Share")}
                  onClick={() => {
                    onClose();
                    onShare(file);
                  }}
                >
                  <Share2 />
                </Button>
              ) : null}
              <SaveToPhotosButton key={file.id} file={file} />
              <Button asChild variant="ghost" size="icon" className="tap-target">
                <a href={`/api/files/${file.id}/download`} aria-label={t("Download")}>
                  <Download />
                </a>
              </Button>
              <DialogClose asChild>
                <Button variant="ghost" size="icon" className="tap-target" aria-label={t("Close")}>
                  <X />
                </Button>
              </DialogClose>
            </header>
            <div
              {...swipeable}
              className={cn("relative flex min-h-0 flex-1 bg-muted pb-[env(safe-area-inset-bottom)]", swipeable === swipe && "touch-none md:p-4")}
            >
              <Stage key={file.id} file={file} />
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
