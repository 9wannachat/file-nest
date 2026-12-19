import { Download, ImageDown, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { FileItem } from "@shared/types";
import { Button } from "@/components/ui/button";
import { isIosHomeScreenApp } from "@/pwa/install";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

/** The whole file is held in memory until shared, so big videos go through a plain download instead. */
export const SAVE_TO_PHOTOS_MAX_BYTES = 200 * 1024 * 1024;

const isMedia = (f: FileItem) => /^(image|video)\//.test(f.contentType);
export const downloadUrl = (f: FileItem) => `/api/files/${f.id}/download`;

/**
 * A browser can't put a download into the iPhone's Photos library; only the share sheet
 * ("Save Image" / "Save Video") can. Offered for images and videos where file sharing works.
 */
export function canSaveToPhotos(file: FileItem): boolean {
  if (!isMedia(file) || file.size > SAVE_TO_PHOTOS_MAX_BYTES) return false;
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [new File([], file.name, { type: file.contentType })] });
  } catch {
    return false;
  }
}

/**
 * Start a download without leaving the app. In the Home Screen app a same-window download replaces
 * the app with iOS's file viewer and there is no way back, so it opens in a Safari sheet with "Done".
 */
export function startDownload(file: FileItem) {
  if (isIosHomeScreenApp()) {
    window.open(downloadUrl(file), "_blank", "noopener");
    return;
  }
  const a = document.createElement("a");
  a.href = downloadUrl(file);
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

type State = { step: "idle" } | { step: "preparing" } | { step: "ready"; file: File };

/**
 * Two taps on purpose: iOS only opens the share sheet straight after a tap, and fetching the
 * file can take longer than that allows. Tap 1 fetches into memory, tap 2 shares.
 * Nothing is written to Cache Storage, IndexedDB or Web Storage.
 */
function ShareFileButton({ file, className, label, icon, idleText, readyText }: {
  file: FileItem;
  className?: string;
  label: boolean;
  icon: ReactNode;
  idleText: string;
  readyText: string;
}) {
  const [state, setState] = useState<State>({ step: "idle" });
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);

  const prepare = async () => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setState({ step: "preparing" });
    try {
      const res = await fetch(downloadUrl(file), { credentials: "same-origin", cache: "no-store", signal: c.signal });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      if (c.signal.aborted) return;
      // The server may label it octet-stream; Photos needs the real media type.
      setState({ step: "ready", file: new File([blob], file.name, { type: file.contentType }) });
      // The icon-only button can't show its new label, so say it.
      toast.success(t("Ready. Tap again to save."));
    } catch {
      if (c.signal.aborted) return;
      setState({ step: "idle" });
      toast.error(t("Couldn’t get the file. Try again."));
    }
  };

  const share = async (f: File) => {
    try {
      await navigator.share({ files: [f] });
      setState({ step: "idle" }); // let go of the memory
    } catch (e) {
      // Closing the sheet is AbortError: keep the file so another tap reopens it.
      if (!(e instanceof DOMException && e.name === "AbortError")) toast.error(t("Couldn’t open the share sheet. Tap again."));
    }
  };

  const text = state.step === "ready" ? readyText : state.step === "preparing" ? t("Preparing…") : idleText;
  return (
    <Button
      type="button"
      variant={state.step === "ready" ? "default" : label ? "outline" : "ghost"}
      size={label ? "sm" : "icon"}
      className={cn("tap-target", className)}
      aria-label={label ? undefined : text}
      aria-busy={state.step === "preparing" || undefined}
      disabled={state.step === "preparing"}
      onClick={() => void (state.step === "ready" ? share(state.file) : prepare())}
    >
      {state.step === "preparing" ? <Loader2 className="animate-spin" aria-hidden /> : icon}
      {label ? <> {text}</> : null}
    </Button>
  );
}

/**
 * Extra button where downloads land in Files (Safari). In the Home Screen app the Download
 * button already goes through the share sheet, so this one would only repeat it.
 */
export function SaveToPhotosButton({ file, className, label = false }: { file: FileItem; className?: string; label?: boolean }) {
  if (!canSaveToPhotos(file) || isIosHomeScreenApp()) return null;
  return <ShareFileButton file={file} className={className} label={label} icon={<ImageDown />} idleText={t("Save to Photos")} readyText={t("Tap to save to Photos")} />;
}

/**
 * Download that never strands the Home Screen app: media goes through the share sheet
 * ("Save Image", "Save to Files"), anything else through `startDownload`.
 */
export function DownloadButton({ file, className, label = false, onDownload }: { file: FileItem; className?: string; label?: boolean; onDownload?: () => void }) {
  if (isIosHomeScreenApp() && canSaveToPhotos(file))
    return <ShareFileButton file={file} className={className} label={label} icon={<Download />} idleText={t("Download")} readyText={t("Tap to save")} />;
  const inner = (
    <>
      <Download />
      {label ? <> {t("Download")}</> : null}
    </>
  );
  const common = { variant: label ? "outline" : "ghost", size: label ? "sm" : "icon", className: cn("tap-target", className) } as const;
  if (onDownload)
    return (
      <Button type="button" {...common} aria-label={label ? undefined : t("Download")} onClick={onDownload}>
        {inner}
      </Button>
    );
  // A real link, so long-press and "Download Linked File" still work. In the Home Screen app it
  // opens in a Safari sheet with "Done" instead of replacing the app.
  return (
    <Button asChild {...common}>
      <a href={downloadUrl(file)} aria-label={label ? undefined : t("Download")} {...(isIosHomeScreenApp() ? { target: "_blank", rel: "noopener" } : {})}>
        {inner}
      </a>
    </Button>
  );
}
