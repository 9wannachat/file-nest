import { Download, FolderOpen, FolderPlus, KeyRound, LogOut, Menu, Plus, Search, Share2, Shield, Trash2, Upload } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useMe } from "@/auth";
import { InstallGuideDialog, useInstallAction } from "@/components/InstallGuide";
import { LanguagePicker } from "@/components/LanguageSwitcher";
import { QuotaBar } from "@/components/quota";
import { useShellActions } from "@/components/shellActions";
import { ThemeSegmented } from "@/components/ThemeToggle";
import { openPalette } from "@/components/TopBar";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

const TAB =
  "flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium text-muted-foreground outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent [&_svg]:size-5";
const ROW =
  "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent [&_svg]:size-5 [&_svg]:text-muted-foreground";

function Tab({ to, active, icon, label }: { to: string; active: boolean; icon: ReactNode; label: string }) {
  return (
    <Link to={to} aria-current={active ? "page" : undefined} className={cn(TAB, active && "text-primary")}>
      {icon}
      <span className="max-w-full truncate px-1">{label}</span>
    </Link>
  );
}

/** Phone navigation: Files, Shared, add, Search and a menu sheet with everything else. */
export function BottomNav() {
  const me = useMe();
  const { pathname } = useLocation();
  const { pickFiles, newFolder, signOut } = useShellActions();
  const install = useInstallAction();
  const [sheet, setSheet] = useState<"add" | "menu" | null>(null);
  useEffect(() => setSheet(null), [pathname]);
  const then = (fn: () => void) => () => {
    setSheet(null);
    fn();
  };
  const inMenu = ["/trash", "/settings", "/admin"].some((p) => pathname.startsWith(p));

  return (
    <>
      <nav
        data-bottom-nav
        aria-label={t("Main")}
        className="glass fixed inset-x-0 bottom-0 z-nav h-(--nav-h) border-t pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="mx-auto flex h-full max-w-lg items-stretch gap-0.5 px-1 py-1">
          <Tab to="/" active={pathname === "/" || pathname.startsWith("/folders/")} icon={<FolderOpen />} label={t("Files")} />
          <Tab to="/shared" active={pathname.startsWith("/shared")} icon={<Share2 />} label={t("Shared")} />
          <div className="flex flex-1 items-center justify-center">
            <button
              type="button"
              aria-label={t("Add")}
              aria-haspopup="dialog"
              onClick={() => setSheet("add")}
              className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95"
            >
              <Plus className="size-6" aria-hidden />
            </button>
          </div>
          <button type="button" className={cn(TAB, pathname.startsWith("/search") && "text-primary")} onClick={openPalette}>
            <Search aria-hidden />
            <span className="max-w-full truncate px-1">{t("Search")}</span>
          </button>
          <button type="button" aria-haspopup="dialog" className={cn(TAB, inMenu && "text-primary")} onClick={() => setSheet("menu")}>
            <Menu aria-hidden />
            <span className="max-w-full truncate px-1">{t("Menu")}</span>
          </button>
        </div>
      </nav>

      <Sheet open={sheet === "add"} onOpenChange={(o) => setSheet(o ? "add" : null)}>
        <SheetContent side="bottom">
          <SheetHeader className="pb-0">
            <SheetTitle>{t("Add")}</SheetTitle>
            <SheetDescription className="sr-only">{t("Upload files or create a folder")}</SheetDescription>
          </SheetHeader>
          <div className="px-2">
            <button type="button" className={ROW} onClick={then(pickFiles)}>
              <Upload aria-hidden /> {t("Upload files")}
            </button>
            <button type="button" className={ROW} onClick={then(newFolder)}>
              <FolderPlus aria-hidden /> {t("New folder")}
            </button>
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={sheet === "menu"} onOpenChange={(o) => setSheet(o ? "menu" : null)}>
        <SheetContent side="bottom">
          <SheetHeader className="pb-0">
            <SheetTitle className="truncate pr-10">{me.user.name ?? me.user.email}</SheetTitle>
            <SheetDescription className="truncate pr-10">{me.user.email}</SheetDescription>
          </SheetHeader>
          <QuotaBar user={me.user} className="px-4 pb-1" />
          <div className="px-2">
            <Link to="/trash" className={ROW}>
              <Trash2 aria-hidden /> {t("Trash")}
            </Link>
            <Link to="/settings" className={ROW}>
              <KeyRound aria-hidden /> {t("Settings & API tokens")}
            </Link>
            {me.user.role === "admin" ? (
              <Link to="/admin" className={ROW}>
                <Shield aria-hidden /> {t("Admin")}
              </Link>
            ) : null}
            {install.available ? (
              <button type="button" className={ROW} onClick={then(install.start)}>
                <Download aria-hidden /> {t("Install app")}
              </button>
            ) : null}
            <button type="button" className={ROW} onClick={then(signOut)}>
              <LogOut aria-hidden /> {t("Sign out")}
            </button>
          </div>
          <div className="grid gap-3 border-t px-4 pt-3">
            <ThemeSegmented />
            <LanguagePicker />
          </div>
        </SheetContent>
      </Sheet>
      <InstallGuideDialog {...install.dialog} />
    </>
  );
}
