import { Search, Share2, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import type { DriveItem, FileItem, FolderItem } from "@shared/types";
import { USAGE_CHANGED_EVENT } from "@/auth";
import { ConfirmDialog } from "@/components/dialogs";
import { FileBrowser } from "@/components/FileBrowser";
import { EmptyState } from "@/components/states";
import { openPalette } from "@/components/TopBar";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { t } from "@/i18n";

const NEWEST = { key: "updated", dir: "desc" } as const;

export function SharedPage() {
  const { data, ...state } = useApi<{ files: FileItem[] }>("/api/shared");
  return (
    <FileBrowser
      mode="shared"
      title={t("Shared with me")}
      items={data?.files ?? null}
      {...state}
      showOwner
      defaultSort={NEWEST}
      empty={
        <EmptyState icon={<Share2 />} title={t("Nothing shared with you yet")}>
          {t("Files other members shared with you (view and download).")}
        </EmptyState>
      }
    />
  );
}

export function TrashPage() {
  const { data, reload, ...state } = useApi<{ folders: FolderItem[]; files: FileItem[] }>("/api/trash");
  const items: DriveItem[] | null = useMemo(() => (data ? [...data.folders, ...data.files] : null), [data]);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const emptyButton = (className?: string) =>
    items?.length ? (
      <Button size="sm" variant="outline" className={className} onClick={() => setConfirmEmpty(true)}>
        <Trash2 /> {t("Empty trash")}
      </Button>
    ) : null;
  return (
    <>
      <FileBrowser
        mode="trash"
        title={t("Trash")}
        description={t("Items in trash still count toward your storage and are deleted forever after the retention period.")}
        items={items}
        reload={reload}
        {...state}
        dateLabel={t("Trashed")}
        defaultSort={NEWEST}
        action={emptyButton()}
        mobileAction={emptyButton("tap-target")}
        empty={<EmptyState icon={<Trash2 />} title={t("Trash is empty")} />}
      />
      <ConfirmDialog
        open={confirmEmpty}
        title={t("Empty trash?")}
        body={t("Everything in your trash will be permanently deleted. This cannot be undone.")}
        confirmLabel={t("Empty trash")}
        destructive
        onClose={() => setConfirmEmpty(false)}
        onConfirm={async () => {
          let left = 1;
          let purged = 0;
          // The server works in batches; keep going until nothing is left.
          for (let i = 0; i < 50 && left > 0; i++) {
            const r = await api<{ purged: number; remaining: number }>("/api/trash/empty", { method: "POST" });
            purged += r.purged;
            left = r.remaining;
          }
          toast.success(t(purged === 1 ? "Deleted {n} item permanently" : "Deleted {n} items permanently", { n: purged }));
          window.dispatchEvent(new Event(USAGE_CHANGED_EVENT));
          void reload();
        }}
      />
    </>
  );
}

export function SearchPage() {
  const [params] = useSearchParams();
  const q = params.get("q") ?? "";
  const { data, ...state } = useApi<{ folders: FolderItem[]; files: FileItem[] }>(q ? `/api/search?q=${encodeURIComponent(q)}` : null);
  const items: DriveItem[] | null = useMemo(() => (data ? [...data.folders, ...data.files] : null), [data]);
  return (
    <FileBrowser
      mode="search"
      title={t("Results for “{q}”", { q })}
      items={items}
      {...state}
      showOwner
      empty={
        <EmptyState icon={<Search />} title={t("No matches")}>
          <p>{t("Search looks at names of your files and files shared with you.")}</p>
          <Button variant="outline" className="mt-4" onClick={openPalette}>
            {t("Search again")}
          </Button>
        </EmptyState>
      }
    />
  );
}
