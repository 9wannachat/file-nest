import { ChevronsUpDown, Download, FolderOpen, KeyRound, Languages, LogOut, RefreshCw, Share2, Shield, Trash2, WifiOff } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { USAGE_CHANGED_EVENT, useAuth, useMe } from "@/auth";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
} from "@/components/ui/sidebar";
import { useOnline } from "@/lib/hooks";
import { useSwUpdate } from "@/pwa/usePwa";
import { UploadPanel } from "@/upload/UploadPanel";
import { UPLOADED_EVENT, useActiveUploads } from "@/upload/UploadProvider";
import { BottomNav } from "./BottomNav";
import { CommandPalette } from "./CommandPalette";
import { InstallGuideDialog, useInstallAction } from "./InstallGuide";
import { Logo } from "./Logo";
import { ThemeSegmented } from "./ThemeToggle";
import { LanguageRadioItems } from "./LanguageSwitcher";
import { QuotaBanner, QuotaBar } from "./quota";
import { ShellActionsProvider, useShellActions } from "./shellActions";
import { t } from "@/i18n";

export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="flex items-center gap-2 bg-warning/20 px-4 py-2 text-sm">
      <WifiOff className="size-4 shrink-0" aria-hidden />
      {t("You are offline. An internet connection is required to open and upload files.")}
    </div>
  );
}

function PwaBar() {
  const active = useActiveUploads();
  const { needRefresh, waitingForUploads, applyUpdate } = useSwUpdate(active);
  if (!needRefresh) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 bg-primary px-4 py-2 text-sm text-primary-foreground">
      <RefreshCw className="size-4" aria-hidden />
      <span className="flex-1">{waitingForUploads ? t("Update will apply when your uploads finish.") : t("A new version of FileNest is available.")}</span>
      {!waitingForUploads ? (
        <Button size="sm" variant="secondary" onClick={applyUpdate}>
          {t("Update")}
        </Button>
      ) : null}
    </div>
  );
}

function InstallItem() {
  const { available, start, dialog } = useInstallAction();
  return (
    <>
      {available ? (
        <SidebarMenuItem>
          <SidebarMenuButton onClick={start} tooltip={t("Install app")}>
            <Download /> <span>{t("Install app")}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      <InstallGuideDialog {...dialog} />
    </>
  );
}

function StorageMeter() {
  const me = useMe();
  return <QuotaBar user={me.user} className="px-2 py-1 text-sidebar-foreground group-data-[collapsible=icon]:hidden" />;
}

function NavItem({ to, icon, label, end }: { to: string; icon: ReactNode; label: string; end?: boolean }) {
  const loc = useLocation();
  const active = end ? loc.pathname === to || loc.pathname.startsWith("/folders/") : loc.pathname.startsWith(to);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={label} className="h-9 text-sidebar-foreground data-[active=true]:[&>svg]:text-primary">
        <Link to={to} aria-current={active ? "page" : undefined}>
          {icon}
          <span>{label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function UserMenu() {
  const me = useMe();
  const { signOut } = useShellActions();
  const navigate = useNavigate();
  const display = me.user.name ?? me.user.email;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" aria-label={t("Account: {email}", { email: me.user.email })} className="data-[state=open]:bg-sidebar-accent">
          <Avatar className="size-8 rounded-lg">
            <AvatarFallback className="rounded-lg bg-primary/15 text-primary">{display.slice(0, 1).toUpperCase()}</AvatarFallback>
          </Avatar>
          <span className="grid flex-1 text-left text-sm leading-tight">
            <span className="truncate font-medium">{display}</span>
            <span className="truncate text-xs text-sidebar-foreground/80">{me.user.email}</span>
          </span>
          <ChevronsUpDown className="ml-auto size-4" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60" align="end" side="top">
        <DropdownMenuLabel className="font-normal">
          <div className="truncate text-sm font-medium">{display}</div>
          <div className="truncate text-xs text-muted-foreground">{me.user.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <ThemeSegmented inMenu />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Languages /> {t("Language")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <LanguageRadioItems />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={() => navigate("/settings")}>
            <KeyRound />{" "}{t("Settings & API tokens")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={signOut}>
          <LogOut />{" "}{t("Sign out")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AppSidebar() {
  const me = useMe();
  return (
    <Sidebar collapsible="icon" aria-label={t("Main")}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link to="/" aria-label={t("FileNest home")}>
                <Logo className="size-8 shrink-0" />
                <span className="text-base font-semibold tracking-tight group-data-[collapsible=icon]:hidden">
                  File<span className="text-primary">Nest</span>
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <NavItem to="/" end icon={<FolderOpen />} label={t("My Drive")} />
              <NavItem to="/shared" icon={<Share2 />} label={t("Shared with me")} />
              <NavItem to="/trash" icon={<Trash2 />} label={t("Trash")} />
              {me.user.role === "admin" ? <NavItem to="/admin" icon={<Shield />} label={t("Admin")} /> : null}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <StorageMeter />
        <SidebarMenu>
          <InstallItem />
          <SidebarMenuItem>
            <UserMenu />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function QuotaBannerForMe() {
  return <QuotaBanner user={useMe().user} />;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { refreshSilently } = useAuth();
  // Keep the storage meter current after uploads/purges: debounced, and a failure
  // never changes auth state (so in-flight uploads keep running).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      clearTimeout(timer);
      timer = setTimeout(refreshSilently, 800);
    };
    window.addEventListener(UPLOADED_EVENT, on);
    window.addEventListener(USAGE_CHANGED_EVENT, on);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(UPLOADED_EVENT, on);
      window.removeEventListener(USAGE_CHANGED_EVENT, on);
    };
  }, [refreshSilently]);

  return (
    <ShellActionsProvider>
      <SidebarProvider className="h-dvh min-h-0">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-popover focus:px-3 focus:py-2 focus:shadow-lg"
        >
          {t("Skip to content")}
        </a>
        <AppSidebar />
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] max-md:pl-[env(safe-area-inset-left)]">
          <OfflineBanner />
          <PwaBar />
          <QuotaBannerForMe />
          {/* Pages render their own sticky TopBar, so content scrolls under it. */}
          <main id="main" data-scroll-root className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none" tabIndex={-1}>
            {children}
          </main>
        </div>
        <UploadPanel />
        <BottomNav />
        <CommandPalette />
      </SidebarProvider>
    </ShellActionsProvider>
  );
}
