import { ChevronLeft, ChevronRight, MoreHorizontal, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { OPEN_PALETTE_EVENT } from "@/components/CommandPalette";
import { Kbd } from "@/components/Kbd";
import { t } from "@/i18n";
import { draggedItems, endItemDrag, isInternalDrag } from "@/lib/dragItems";
import { cn } from "@/lib/utils";
import type { DriveItem } from "@shared/types";

export interface Crumb {
  /** Folder id; null = My Drive. */
  id: string | null;
  label: string;
  to: string;
}

export const openPalette = () => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));

function CrumbLink({ crumb, onDropItems }: { crumb: Crumb; onDropItems?: (items: DriveItem[], folderId: string | null) => void }) {
  const [over, setOver] = useState(false);
  return (
    <Link
      to={crumb.to}
      className={cn(
        "max-w-44 truncate rounded-md px-1.5 py-1 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
        over && "bg-selected text-foreground ring-2 ring-primary",
      )}
      draggable={false}
      onDragOver={(e) => {
        if (!onDropItems || !isInternalDrag(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const items = draggedItems();
        if (!onDropItems || !items || !isInternalDrag(e)) return;
        e.preventDefault();
        endItemDrag();
        onDropItems(items, crumb.id);
      }}
    >
      {crumb.label}
    </Link>
  );
}

/**
 * Sticky page header. Phones: back button, title (with the parent above it) and `actions`.
 * Larger screens: sidebar toggle, breadcrumb and search. `children` is an optional toolbar row.
 */
export function TopBar({
  title,
  crumbs = [],
  actions,
  children,
  onDropItems,
}: {
  title: string;
  /** Ancestors, outermost first. */
  crumbs?: Crumb[];
  actions?: ReactNode;
  children?: ReactNode;
  onDropItems?: (items: DriveItem[], folderId: string | null) => void;
}) {
  const parent = crumbs.at(-1);
  // Long paths keep the first and last ancestor; the rest goes into a menu.
  const hidden = crumbs.length > 3 ? crumbs.slice(1, -1) : [];
  const shown = hidden.length ? [crumbs[0]!, crumbs.at(-1)!] : crumbs;
  const sep = <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
  return (
    <header className="glass sticky top-0 z-bar border-b">
      <div className="flex h-14 items-center gap-1 px-2 md:gap-2 md:px-4">
        <SidebarTrigger aria-label={t("Toggle navigation")} className="hidden size-8 md:inline-flex" />
        {parent ? (
          <Button asChild variant="ghost" size="icon" className="tap-target md:hidden">
            <Link to={parent.to} aria-label={t("Back to {name}", { name: parent.label })}>
              <ChevronLeft className="size-5" />
            </Link>
          </Button>
        ) : null}
        <div className={cn("flex min-w-0 flex-1 items-center gap-0.5", !parent && "max-md:pl-2")}>
          {shown.length ? (
            <nav aria-label={t("Folder path")} className="hidden min-w-0 shrink items-center gap-0.5 md:flex">
              <CrumbLink crumb={shown[0]!} onDropItems={onDropItems} />
              {sep}
              {hidden.length ? (
                <>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={t("Show hidden folders")}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="max-w-72">
                      {hidden.map((c) => (
                        <DropdownMenuItem key={c.id} asChild>
                          <Link to={c.to}>
                            <span className="truncate">{c.label}</span>
                          </Link>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  {sep}
                </>
              ) : null}
              {shown.slice(1).map((c) => (
                <span key={c.id} className="flex min-w-0 items-center gap-0.5">
                  <CrumbLink crumb={c} onDropItems={onDropItems} />
                  {sep}
                </span>
              ))}
            </nav>
          ) : null}
          <div className="min-w-0 md:px-1.5">
            {parent ? <div className="truncate text-xs leading-tight text-muted-foreground md:hidden">{parent.label}</div> : null}
            <h1 className="truncate text-base leading-tight font-semibold tracking-tight md:text-lg">{title}</h1>
          </div>
        </div>
        <Button
          variant="outline"
          className="hidden w-56 justify-start gap-2 text-muted-foreground md:inline-flex lg:w-72"
          onClick={openPalette}
          aria-label={t("Search files")}
        >
          <Search className="size-4" />
          <span className="truncate font-normal">{t("Search files…")}</span>
          <Kbd className="ml-auto">⌘K</Kbd>
        </Button>
        {actions ? <div className="flex items-center md:hidden">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}
