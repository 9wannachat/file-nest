import { FolderPlus, Plus, Upload, UploadCloud } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import type { FolderListing } from "@shared/types";
import { FileBrowser } from "@/components/FileBrowser";
import { withListParams } from "@/components/listControls";
import { FOLDER_CHANGED_EVENT, useShellActions } from "@/components/shellActions";
import { EmptyState } from "@/components/states";
import type { Crumb } from "@/components/TopBar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { isFileDrag } from "@/lib/dragItems";
import { useApi } from "@/lib/hooks";
import { UPLOADED_EVENT } from "@/upload/UploadProvider";
import { t } from "@/i18n";

function NewMenu() {
  const { pickFiles, newFolder } = useShellActions();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm">
          <Plus /> {t("New")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onSelect={pickFiles}>
          <Upload /> {t("Upload files")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={newFolder}>
          <FolderPlus /> {t("New folder")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DrivePage() {
  const current = useParams().folderId ?? null;
  const { data, error, failure, loading, reload } = useApi<FolderListing>(current ? `/api/folders/${encodeURIComponent(current)}` : "/api/folders/root");
  const { upload, pickFiles } = useShellActions();
  const [params] = useSearchParams();
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const items = useMemo(() => (data ? [...data.folders, ...data.files] : null), [data]);

  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<{ folderId: string | null }>).detail.folderId === current) void reload();
    };
    window.addEventListener(UPLOADED_EVENT, on);
    window.addEventListener(FOLDER_CHANGED_EVENT, on);
    return () => {
      window.removeEventListener(UPLOADED_EVENT, on);
      window.removeEventListener(FOLDER_CHANGED_EVENT, on);
    };
  }, [current, reload]);

  const title = data?.folder?.name ?? (current ? t("Folder") : t("My Drive"));
  const crumbs: Crumb[] = current
    ? [
        { id: null, label: t("My Drive"), to: withListParams("/", params) },
        ...(data?.breadcrumb ?? []).slice(0, -1).map((b) => ({ id: b.id, label: b.name, to: withListParams(`/folders/${b.id}`, params) })),
      ]
    : [];

  return (
    <div
      className="relative min-h-full"
      onDragEnter={(e) => {
        if (!isFileDrag(e)) return;
        depth.current++;
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setDragging(false);
      }}
      onDragOver={(e) => {
        if (isFileDrag(e)) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        depth.current = 0;
        setDragging(false);
        upload(e.dataTransfer.files);
      }}
    >
      <FileBrowser
        mode="drive"
        title={title}
        crumbs={crumbs}
        items={items}
        loading={loading}
        error={error}
        failure={failure}
        reload={reload}
        action={<NewMenu />}
        empty={
          <EmptyState icon={<UploadCloud />} title={current ? t("This folder is empty") : t("Your Drive is empty")}>
            <p>{t("New files are private until you share them.")}</p>
            <Button className="mt-4" onClick={pickFiles}>
              <Upload /> {t("Upload files")}
            </Button>
          </EmptyState>
        }
        footer={data?.truncated ? <p className="px-6 py-3 text-sm text-muted-foreground">{t("Showing the first 2,000 items.")}</p> : null}
      />
      {dragging ? (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-selected/90">
          <div className="flex flex-col items-center gap-2">
            <UploadCloud className="size-10 text-primary" aria-hidden />
            <p className="font-semibold">{t("Drop to upload to {name}", { name: title })}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
