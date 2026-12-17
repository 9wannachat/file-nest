import { AlertTriangle, CloudOff, FolderX, Loader2, Lock, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

export function Spinner({ className, label = t("Loading") }: { className?: string; label?: string }) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-2 text-muted-foreground", className)}>
      <Loader2 className="size-5 animate-spin" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <div className="flex size-14 items-center justify-center rounded-xl bg-muted text-muted-foreground [&_svg]:size-6">{icon}</div>
      <h2 className="text-base font-semibold">{title}</h2>
      {children ? <div className="max-w-sm text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="m-4 flex flex-col items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm sm:flex-row sm:items-center"
    >
      <span className="flex flex-1 items-start gap-2">
        <AlertTriangle className="size-5 shrink-0 text-destructive" aria-hidden />
        {message}
      </span>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t("Try again")}
        </Button>
      ) : null}
    </div>
  );
}

/** Why a page could not load, and what to do about it. Unknown failures show the server's message. */
export function LoadError({ failure, message, onRetry }: { failure: ApiError | null; message: string; onRetry?: () => void }) {
  const retry = onRetry ? (
    <Button variant="outline" onClick={onRetry}>
      {t("Try again")}
    </Button>
  ) : null;
  const home = (
    <Button asChild variant="outline">
      <Link to="/">{t("Go to My Drive")}</Link>
    </Button>
  );
  const view = !failure
    ? null
    : failure.status === 0
      ? { icon: <WifiOff />, title: t("Can’t reach FileNest"), text: t("Check your connection. This page reloads when you’re back online."), action: retry }
      : failure.status === 403
        ? { icon: <Lock />, title: t("You don’t have permission"), text: t("Ask the owner or an Admin for access."), action: home }
        : failure.status === 404
          ? { icon: <FolderX />, title: t("This isn’t available"), text: t("It may have been moved or deleted, or you may not have access."), action: home }
          : failure.code === "storage_unavailable" || failure.status === 503
            ? { icon: <CloudOff />, title: t("Storage is unavailable"), text: t("Your files are safe. Try again in a few minutes."), action: retry }
            : null;
  if (!view) return <ErrorState message={message} onRetry={onRetry} />;
  return (
    <div role="alert">
      <EmptyState icon={view.icon} title={view.title}>
        <p>{view.text}</p>
        <div className="mt-4">{view.action}</div>
      </EmptyState>
    </div>
  );
}

/** Placeholder with the real row height, so nothing jumps when the files arrive. */
export function ListSkeleton({ rows = 8, grid = false }: { rows?: number; grid?: boolean }) {
  return (
    <div
      className={grid ? "grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3 px-4 pt-3 sm:grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] md:px-5" : "px-4 pt-1 md:px-6"}
      aria-busy="true"
      aria-label={t("Loading files")}
      role="status"
    >
      {Array.from({ length: rows }).map((_, i) =>
        grid ? (
          <Skeleton key={i} className="h-36 rounded-lg" />
        ) : (
          <div key={i} className="flex h-[56px] items-center gap-3 md:h-[40px]">
            <Skeleton className="size-5 shrink-0 rounded" />
            <Skeleton className={cn("h-3.5", i % 2 ? "w-1/3" : "w-1/2")} />
            <Skeleton className="ml-auto hidden h-3.5 w-24 md:block" />
          </div>
        ),
      )}
    </div>
  );
}
