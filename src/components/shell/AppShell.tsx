"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  BarChart3,
  CalendarDays,
  CalendarOff,
  ChevronsLeft,
  ChevronsRight,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  Tags,
  Users,
  X,
} from "lucide-react";
import { Button, cn, FeedbackProvider } from "../ui";
import { applyTheme, type Theme } from "./theme";

const NAV = [
  { href: "/", label: "Oversigt", icon: LayoutDashboard },
  { href: "/skema", label: "Skema", icon: CalendarDays },
  { href: "/lydhold", label: "Lydhold", icon: Users },
  { href: "/roller", label: "Roller", icon: Tags },
  { href: "/fravaer", label: "Fravær", icon: CalendarOff },
  { href: "/statistik", label: "Statistik", icon: BarChart3 },
  { href: "/indstillinger", label: "Indstillinger", icon: Settings },
];

function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-primary text-white">
        <svg viewBox="0 0 32 32" className="size-5" aria-hidden>
          <path d="M9 21V11m4.67 13V8m4.66 13V11M23 18v-4" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" fill="none" />
        </svg>
      </div>
      {!compact && <span className="text-[15px] font-semibold tracking-tight">AV Schedule</span>}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setCollapsed(localStorage.getItem("av-sidebar") === "1");
    setIsDark(document.documentElement.classList.contains("dark"));
  }, []);
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem("av-sidebar", c ? "0" : "1");
      return !c;
    });
  };
  const toggleTheme = () => {
    const next: Theme = isDark ? "light" : "dark";
    setIsDark(next === "dark");
    applyTheme(next);
    fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ appearance: { theme: next } }) }).catch(() => {});
  };
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  };

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  const nav = (compact: boolean) => (
    <nav aria-label="Hovedmenu" className="flex flex-1 flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          title={compact ? label : undefined}
          aria-current={isActive(href) ? "page" : undefined}
          className={cn(
            "flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
            compact && "justify-center px-0",
            isActive(href) ? "bg-primary-soft text-primary-ink" : "text-muted hover:bg-surface-2 hover:text-ink",
          )}
        >
          <Icon className="size-[18px] shrink-0" aria-hidden />
          {!compact && label}
        </Link>
      ))}
    </nav>
  );

  const footer = (compact: boolean) => (
    <div className={cn("flex gap-1 border-t border-line pt-3", compact ? "flex-col items-center" : "items-center")}>
      <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label={isDark ? "Skift til lyst tema" : "Skift til mørkt tema"} title="Skift tema">
        {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
      </Button>
      <Button variant="ghost" size={compact ? "icon" : "sm"} onClick={logout} aria-label="Log ud" title="Log ud" className={cn(!compact && "flex-1 justify-start")}>
        <LogOut className="size-4" />
        {!compact && "Log ud"}
      </Button>
    </div>
  );

  return (
    <FeedbackProvider>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2">
        Spring til indhold
      </a>
      <div className="flex min-h-dvh">
        {/* Desktop sidebar */}
        <aside
          className={cn(
            "sticky top-0 hidden h-dvh shrink-0 flex-col gap-6 border-r border-line bg-surface px-3 py-4 transition-[width] lg:flex",
            collapsed ? "w-[68px]" : "w-60",
          )}
        >
          <div className={cn("flex items-center", collapsed ? "justify-center" : "justify-between px-1")}>
            <Logo compact={collapsed} />
            {!collapsed && (
              <Button variant="ghost" size="icon" onClick={toggleCollapsed} aria-label="Skjul menu">
                <ChevronsLeft className="size-4" />
              </Button>
            )}
          </div>
          {collapsed && (
            <Button variant="ghost" size="icon" onClick={toggleCollapsed} aria-label="Udvid menu" className="mx-auto -mt-3">
              <ChevronsRight className="size-4" />
            </Button>
          )}
          {nav(collapsed)}
          {footer(collapsed)}
        </aside>

        {/* Mobile top bar + drawer */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface/90 px-4 backdrop-blur lg:hidden">
            <Logo />
            <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)} aria-label="Åbn menu" aria-expanded={mobileOpen}>
              <Menu className="size-5" />
            </Button>
          </header>
          {mobileOpen && (
            <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
              <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
              <div className="absolute inset-y-0 right-0 flex w-72 max-w-[85%] flex-col gap-6 border-l border-line bg-surface px-3 py-4 shadow-xl">
                <div className="flex items-center justify-between px-1">
                  <Logo />
                  <Button variant="ghost" size="icon" onClick={() => setMobileOpen(false)} aria-label="Luk menu">
                    <X className="size-5" />
                  </Button>
                </div>
                {nav(false)}
                {footer(false)}
              </div>
            </div>
          )}
          <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </main>
        </div>
      </div>
    </FeedbackProvider>
  );
}
