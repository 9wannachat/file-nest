import { ImageDown, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { FileItem } from "@shared/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

/** The whole file is held in memory until shared, so big videos go through a plain download instead. */
export const SAVE_TO_PHOTOS_MAX_BYTES = 200 * 1024 * 1024;

const isMedia = (f: FileItem) => /^(image|video)\//.test(f.contentType);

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

type State = { step: "idle" } | { step: "preparing" } | { step: "ready"; file: File };

/**
 * Two taps on purpose: iOS only opens the share sheet straight after a tap, and fetching the
 * file can take longer than that allows. Tap 1 fetches into memory, tap 2 shares.
 * Nothing is written to Cache Storage, IndexedDB or Web Storage.
 */
export function SaveToPhotosButton({ file, className, label = false }: { file: FileItem; className?: string; label?: boolean }) {
  const [state, setState] = useState<State>({ step: "idle" });
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);

  if (!canSaveToPhotos(file)) return null;

  const prepare = async () => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setState({ step: "preparing" });
    try {
      const res = await fetch(`/api/files/${file.id}/download`, { credentials: "same-origin", cache: "no-store", signal: c.signal });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      if (c.signal.aborted) return;
      // The server may label it octet-stream; Photos needs the real media type.
      setState({ step: "ready", file: new File([blob], file.name, { type: file.contentType }) });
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

  const text =
    state.step === "ready" ? t("Tap to save to Photos") : state.step === "preparing" ? t("Preparing…") : t("Save to Photos");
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
      {state.step === "preparing" ? <Loader2 className="animate-spin" aria-hidden /> : <ImageDown />}
      {label ? <> {text}</> : null}
    </Button>
  );
}
