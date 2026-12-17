import { File, FileArchive, FileImage, FileSpreadsheet, FileText, FileVideo, Folder, Music } from "lucide-react";
import type { DriveItem, FileItem } from "@shared/types";
import { cn } from "@/lib/utils";

export type FileCategory = "image" | "video" | "audio" | "document" | "other";

const DOC_EXT = /\.(pdf|txt|md|rtf|csv|docx?|xlsx?|pptx?|odt|ods|odp|pages|numbers|key)$/i;

/** Sniffed content type first; Office files arrive as octet-stream, so their extension decides. */
export function fileCategory(f: Pick<FileItem, "contentType" | "name">): FileCategory {
  const ct = f.contentType;
  if (ct.startsWith("image/")) return "image";
  if (ct.startsWith("video/")) return "video";
  if (ct.startsWith("audio/")) return "audio";
  if (ct === "application/pdf" || ct.startsWith("text/") || DOC_EXT.test(f.name)) return "document";
  return "other";
}

export function fileIcon(f: FileItem, className = "") {
  switch (fileCategory(f)) {
    case "image":
      return <FileImage aria-hidden className={cn("text-file-image", className)} />;
    case "video":
      return <FileVideo aria-hidden className={cn("text-file-video", className)} />;
    case "audio":
      return <Music aria-hidden className={cn("text-file-audio", className)} />;
    case "document": {
      const Icon = /\.(csv|xlsx?|ods|numbers)$/i.test(f.name) ? FileSpreadsheet : FileText;
      return <Icon aria-hidden className={cn("text-file-document", className)} />;
    }
    default: {
      const Icon = /\.(zip|rar|7z|tar|gz|tgz)$/i.test(f.name) ? FileArchive : File;
      return <Icon aria-hidden className={cn("text-muted-foreground", className)} />;
    }
  }
}

export function ItemIcon({ item, className }: { item: DriveItem; className?: string }) {
  return item.kind === "folder" ? <Folder aria-hidden className={cn("fill-primary/15 text-primary", className)} /> : fileIcon(item, className);
}
