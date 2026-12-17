import { CheckCircle2, ChevronDown, ChevronUp, FolderUp, Pause, Play, RotateCcw, X, XCircle } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { ResumableUpload } from "@shared/types";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { Progress } from "@/components/ui/progress";
import { cn, formatBytes } from "@/lib/utils";
import { useUploads, type UploadItem } from "./UploadProvider";
import { t, type MessageKey } from "@/i18n";

const label: Record<UploadItem["state"], MessageKey> = {
  queued: "Waiting",
  uploading: "Uploading",
  paused: "Paused",
  finalizing: "Verifying",
  done: "Done",
  error: "Failed",
  canceled: "Canceled",
};

/** An upload left unfinished in an earlier visit: choose the same file to continue. */
function UnfinishedRow({ u }: { u: ResumableUpload }) {
  const { resumeWithFile, discardUnfinished } = useUploads();
  const input = useRef<HTMLInputElement>(null);
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{u.name}</div>
        <div className="text-xs text-muted-foreground">{t("Unfinished · {size} · choose the same file to continue", { size: formatBytes(u.size) })}</div>
      </div>
      <input
        ref={input}
        type="file"
        className="hidden"
        aria-label={t("Choose {name} to continue uploading", { name: u.name })}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          const err = resumeWithFile(u, f);
          if (err) toast.error(err);
        }}
      />
      <Button size="sm" variant="outline" onClick={() => input.current?.click()}>
        <FolderUp /> {t("Continue")}
      </Button>
      <Button size="icon-sm" variant="ghost" className="tap-target" aria-label={t("Discard {name}", { name: u.name })} onClick={() => discardUnfinished(u.uploadId)}>
        <X />
      </Button>
    </li>
  );
}

/** Progress of everything being sent now or already sent, by size. Failed and canceled files do not count. */
export function totalProgress(items: UploadItem[]): number {
  let size = 0;
  let sent = 0;
  for (const i of items) {
    if (i.state === "error" || i.state === "canceled") continue;
    const n = Math.max(1, i.file.size);
    size += n;
    sent += n * (i.state === "done" ? 1 : i.progress);
  }
  // 100% is shown only once the server has confirmed every file.
  return size ? Math.min(99, Math.floor((sent / size) * 100)) : 0;
}

/** Upload dock: bottom right on larger screens, a slim bar above the navigation on phones. Stays across pages. */
export function UploadPanel() {
  const { items, active, unfinished, retry, cancel, pause, resume, clearFinished } = useUploads();
  const mobile = useIsMobile();
  const [choice, setOpen] = useState<boolean | null>(null);
  const open = choice ?? !mobile;
  if (!items.length && !unfinished.length) return null;
  const failed = items.filter((i) => i.state === "error").length;
  const done = items.filter((i) => i.state === "done").length;
  const paused = items.filter((i) => i.state === "paused").length;
  const percent = totalProgress(items);

  return (
    <section
      aria-label={t("Uploads")}
      className="glass-strong fixed inset-x-2 bottom-[calc(var(--nav-h)+0.5rem)] z-dock overflow-hidden rounded-xl border shadow-lg md:inset-x-auto md:right-4 md:bottom-4 md:w-[22rem]"
    >
      <header className="flex min-h-11 items-center gap-1 py-1 pr-1 pl-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold" aria-live="polite">
            {active
              ? t(active > 1 ? "Uploading {n} files" : "Uploading {n} file", { n: active })
              : failed
                ? t(failed > 1 ? "{n} uploads failed" : "{n} upload failed", { n: failed })
                : !items.length
                  ? t("Unfinished uploads")
                  : paused
                    ? t("Uploads paused")
                    : t("Uploads complete")}
          </h2>
          {items.length ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              {active || paused ? `${percent}% · ` : ""}
              {t("{n} done", { n: done })}
              {failed ? t(" · {n} failed", { n: failed }) : ""}
            </p>
          ) : null}
        </div>
        {!active && items.length ? (
          <Button size="sm" variant="ghost" className="tap-target" onClick={clearFinished}>
            {t("Clear")}
          </Button>
        ) : null}
        <Button size="icon-sm" variant="ghost" className="tap-target" aria-label={open ? t("Collapse uploads") : t("Expand uploads")} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown /> : <ChevronUp />}
        </Button>
      </header>
      {active || paused ? <Progress value={percent} aria-label={t("Total upload progress")} className="h-1 rounded-none" /> : null}
      {open ? (
        <ul className="max-h-[min(18rem,45dvh)] divide-y overflow-y-auto overscroll-contain border-t">
          {unfinished.map((u) => (
            <UnfinishedRow key={u.uploadId} u={u} />
          ))}
          {items.map((i) => (
            <li key={i.key} className="flex items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{i.file.name}</div>
                <div className={cn("text-xs", i.state === "error" ? "text-destructive" : "text-muted-foreground")}>
                  {i.state === "error" ? i.error : `${t(label[i.state])} · ${i.state === "uploading" ? `${Math.floor(i.progress * 100)}% · ` : ""}${formatBytes(i.file.size)}`}
                </div>
                {i.state === "uploading" || i.state === "finalizing" || i.state === "paused" ? (
                  <Progress value={Math.round(i.progress * 100)} aria-label={t("{name} progress", { name: i.file.name })} className="mt-1.5 h-1.5" />
                ) : null}
              </div>
              {i.state === "done" ? <CheckCircle2 className="size-5 text-success" aria-label={t("Done")} /> : null}
              {i.state === "canceled" ? <XCircle className="size-5 text-muted-foreground" aria-label={t("Canceled")} /> : null}
              {i.state === "error" ? (
                <Button size="sm" variant="outline" className="tap-target" onClick={() => retry(i.key)}>
                  <RotateCcw />{" "}{t("Retry")}
                </Button>
              ) : null}
              {i.multipart && i.state === "uploading" ? (
                <Button size="icon-sm" variant="ghost" className="tap-target" aria-label={t("Pause {name}", { name: i.file.name })} onClick={() => pause(i.key)}>
                  <Pause />
                </Button>
              ) : null}
              {i.state === "paused" ? (
                <Button size="icon-sm" variant="ghost" className="tap-target" aria-label={t("Resume {name}", { name: i.file.name })} onClick={() => resume(i.key)}>
                  <Play />
                </Button>
              ) : null}
              {["queued", "uploading", "paused"].includes(i.state) ? (
                <Button size="icon-sm" variant="ghost" className="tap-target" aria-label={t("Cancel {name}", { name: i.file.name })} onClick={() => cancel(i.key)}>
                  <X />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
