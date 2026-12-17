import { Activity, Database, Globe, HardDrive, LayoutDashboard, Mail, Settings2, Users } from "lucide-react";
import { useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { TopBar } from "@/components/TopBar";
import { cn } from "@/lib/utils";
import { t, type MessageKey } from "@/i18n";

const NAV: { to: string; label: MessageKey; icon: typeof Users; end?: boolean }[] = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/admin/members", label: "Members", icon: Users },
  { to: "/admin/usage", label: "Usage", icon: HardDrive },
  { to: "/admin/invitations", label: "Invitations", icon: Mail },
  { to: "/admin/links", label: "Public links", icon: Globe },
  { to: "/admin/settings", label: "Settings", icon: Settings2 },
  { to: "/admin/storage", label: "Storage", icon: Database },
  { to: "/admin/audit", label: "Audit log", icon: Activity },
];

/** Admin Console shell: section tabs in the sticky header (scrollable on small screens) + page outlet. */
export function AdminLayout() {
  const { pathname } = useLocation();
  const tabs = useRef<HTMLUListElement>(null);
  // Keep the current section visible in the scrolling tab row.
  useEffect(() => {
    const row = tabs.current;
    const tab = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (row && tab) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [pathname]);
  return (
    <>
      <TopBar title={t("Admin Console")}>
        <nav aria-label={t("Admin sections")} className="border-t border-border/60 md:px-2">
          <ul ref={tabs} className="relative flex overflow-x-auto overscroll-x-contain px-1 [scrollbar-width:none]">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      "inline-flex h-11 items-center gap-2 border-b-2 px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset max-md:min-h-[44px]",
                      isActive ? "border-primary text-foreground" : "border-transparent",
                    )
                  }
                >
                  <Icon className="size-4" aria-hidden /> {t(label)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </TopBar>
      <div className="page-end mx-auto max-w-6xl px-3 pt-4 md:px-6 md:pt-5">
        <Outlet />
      </div>
    </>
  );
}
