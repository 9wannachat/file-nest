import { ChevronRight, Folder, Home } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { FolderListing } from "@shared/types";
import { ErrorState, Spinner } from "@/components/states";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { t } from "@/i18n";

export function NameDialog({
  open,
  title,
  initial,
  submitLabel,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  initial: string;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setName(initial);
      setError(null);
    }
  }, [open, initial]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError(t("Name is required"));
    setBusy(true);
    setError(null);
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        placement="center"
        className="sm:max-w-md"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const el = (e.currentTarget as HTMLElement).querySelector("input");
          el?.focus();
          const dot = initial.lastIndexOf(".");
          el?.setSelectionRange(0, dot > 0 ? dot : initial.length);
        }}
      >
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="sr-only">{title}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="name-input">{t("Name")}</Label>
            <Input
              id="name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={255}
              aria-invalid={!!error}
              aria-describedby={error ? "name-error" : undefined}
            />
            {error ? (
              <p id="name-error" role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Spinner className="text-primary-foreground" /> : null}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  destructive,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          <AlertDialogAction
            className={destructive ? buttonVariants({ variant: "destructive" }) : undefined}
            disabled={busy}
            onClick={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } catch (err) {
                toast.error(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Folder picker for "Move to". */
export function MoveDialog({
  open,
  itemName,
  excludeFolderIds = [],
  onClose,
  onMove,
}: {
  open: boolean;
  itemName: string;
  excludeFolderIds?: string[];
  onClose: () => void;
  onMove: (folderId: string | null) => Promise<void>;
}) {
  const [at, setAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, loading, error, reload } = useApi<FolderListing>(open ? (at ? `/api/folders/${at}` : "/api/folders/root") : null);
  useEffect(() => {
    if (open) setAt(null);
  }, [open]);
  const folders = data?.folders.filter((f) => !excludeFolderIds.includes(f.id)) ?? [];
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="md:max-w-md">
        <DialogHeader>
          <DialogTitle className="truncate">{t("Move “")}{itemName}”</DialogTitle>
          <DialogDescription>{t("Choose a destination folder")}</DialogDescription>
        </DialogHeader>
        <nav aria-label={t("Destination path")} className="flex flex-wrap items-center gap-1 text-sm">
          <Button variant="ghost" size="sm" onClick={() => setAt(null)}>
            <Home />{" "}{t("My Drive")}
          </Button>
          {data?.breadcrumb.map((b) => (
            <span key={b.id} className="inline-flex items-center gap-1">
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
              <Button variant="ghost" size="sm" onClick={() => setAt(b.id)}>
                {b.name}
              </Button>
            </span>
          ))}
        </nav>
        <ScrollArea className="h-64 rounded-md border">
          <div className="p-1">
            {loading ? <Spinner className="m-4" /> : null}
            {error ? <ErrorState message={error} onRetry={reload} /> : null}
            {data && !folders.length ? <p className="p-4 text-sm text-muted-foreground">{t("No subfolders here.")}</p> : null}
            {folders.map((f) => (
              <button
                key={f.id}
                className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm hover:bg-accent"
                onClick={() => setAt(f.id)}
              >
                <Folder className="size-5 fill-primary/15 text-primary" /> <span className="flex-1 truncate">{f.name}</span>
                <ChevronRight className="size-4 text-muted-foreground" />
              </button>
            ))}
          </div>
        </ScrollArea>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button
            disabled={busy || loading}
            onClick={async () => {
              setBusy(true);
              try {
                await onMove(at);
                onClose();
              } catch (e) {
                toast.error(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Move here")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
