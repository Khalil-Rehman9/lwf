"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "./ui";

export const ICONS: Record<string, string> = {
  "floor": "<path d=\"M3 12h4l3-8 4 16 3-8h4\"/>",
  "calls": "<path d=\"M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z\"/>",
  "leads": "<circle cx=\"9\" cy=\"8\" r=\"3.5\"/><path d=\"M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5\"/>",
  "campaigns": "<path d=\"M4 4v17M4 5h13l-2.5 4L17 13H4\"/>",
  "calendar": "<rect x=\"3.5\" y=\"5\" width=\"17\" height=\"15\" rx=\"3\"/><path d=\"M3.5 10h17M8 3v4M16 3v4\"/>",
  "dnc": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M6 6l12 12\"/>",
  "settings": "<path d=\"M4 7h10M18 7h2M4 17h2M10 17h10\"/><circle cx=\"16\" cy=\"7\" r=\"2\"/><circle cx=\"8\" cy=\"17\" r=\"2\"/>",
  "health": "<path d=\"M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z\"/>",
  "qa": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M8 12.5l2.7 2.7L16 9.5\"/>",
  "login": "<path d=\"M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l4 4-4 4M14 12H4\"/>"
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none" dangerouslySetInnerHTML={{ __html: ICONS[name] ?? "" }} />;
}

export type NavItem = { href: string; label: string; icon: string; badge?: { text: string; warn?: boolean } };
const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

export function Rail({ items, username, role }: { items: NavItem[]; username: string; role: string }) {
  const path = usePathname();
  return (
    <aside className="rail-scroll z-30 flex flex-none gap-1 overflow-x-auto border-b border-border bg-card px-2.5 py-2 max-md:sticky max-md:top-0 md:sticky md:top-0 md:h-screen md:w-[216px] md:flex-col md:gap-0.5 md:self-start md:overflow-y-auto md:border-b-0 md:border-r md:p-3">
      <Link href="/" className="hidden items-center gap-2.5 px-2 pb-3.5 pt-1.5 hover:no-underline md:flex">
        <span className="flex h-7 w-7 flex-none items-center justify-center rounded-[9px] bg-brand text-sm font-bold text-white">A</span>
        <span><b className="block text-sm leading-tight tracking-[-0.02em] text-fg">Alex</b><span className="text-[11px] text-muted">Light Work Finance</span></span>
      </Link>
      <nav aria-label="Main" className="flex gap-1 md:flex-col md:gap-0.5">
        <div className="hidden px-3 pb-1 pt-2.5 text-[11px] uppercase tracking-[0.06em] text-muted md:block">App</div>
        {items.map((i) => {
          const active = isActive(path, i.href);
          return (
            <Link key={i.href} href={i.href} aria-current={active ? "page" : undefined}
              className={`relative flex min-h-11 flex-none items-center gap-2 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors hover:no-underline md:min-h-10 md:gap-3 ${active ? "bg-ink font-semibold text-on-ink" : "text-fg hover:bg-hover"}`}>
              <Icon name={i.icon} /><span>{i.label}</span>
              {i.badge && <span className={`ml-auto hidden h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold text-white md:flex ${i.badge.warn ? "bg-[#b07408]" : "bg-brand"}`}>{i.badge.text}</span>}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto hidden pt-2 md:block">
        <LogoutButton />
        <Link href="/account" title="Account and password" aria-label="Account and password" className="mt-2 flex items-center gap-2.5 rounded-xl border-t border-border px-2 pt-3 hover:bg-hover hover:no-underline">
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full border border-border bg-card text-[13px] font-bold">{username.slice(0, 1).toUpperCase()}</span>
          <div className="min-w-0"><b className="block truncate text-[13px]">{username}</b><span className="text-[11px] text-muted">{role}</span></div>
        </Link>
      </div>
    </aside>
  );
}

export function LogoutButton({ compact = false }: { compact?: boolean }) {
  const router = useRouter(); const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy}
      className={compact ? "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-field px-3 text-xs font-medium text-fg-secondary hover:bg-hover disabled:opacity-60" : "flex min-h-10 w-full items-center gap-3 rounded-full px-3 text-sm font-medium text-fg hover:bg-hover disabled:opacity-60"}
      onClick={async () => { setBusy(true); await fetch("/api/auth/logout", { method: "POST" }); router.replace("/login"); router.refresh(); }}>
      <Icon name="login" size={compact ? 14 : 18} />{busy ? "Signing out…" : "Log out"}
    </button>
  );
}

type Theme = "light" | "dark";
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);
  useEffect(() => {
    const attr = document.documentElement.getAttribute("data-theme");
    setTheme(attr === "dark" || attr === "light" ? attr : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  }, []);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`} disabled={!theme}
      onClick={() => {
        document.documentElement.setAttribute("data-theme", next); setTheme(next);
        try { localStorage.setItem("alex-theme", next); } catch { /* storage unavailable: theme still applies for this visit */ }
      }}
      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-field bg-card text-fg-secondary transition-colors hover:bg-hover">
      {theme === "dark"
        ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
        : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" /></svg>}
    </button>
  );
}

const TITLES: [string, string][] = [
  ["/calls/", "Call detail"], ["/leads/", "Lead detail"], ["/calls", "Calls"], ["/leads", "Leads"], ["/campaigns", "Campaigns"], ["/calendar", "Calendar"],
  ["/dnc", "Do not call"], ["/account", "Account"], ["/settings", "Settings"], ["/health", "Health"], ["/qa", "QA"],
];
export function Topbar({ username, role, mode, killSwitch, dialerOff }: { username: string; role: string; mode: "test" | "live"; killSwitch: boolean; dialerOff: boolean }) {
  const path = usePathname();
  const here = path === "/" ? "Floor" : (TITLES.find(([p]) => path.startsWith(p)) ?? [0, "Alex"])[1];
  return (
    <div className="z-20 flex flex-wrap items-center gap-2.5 border-b border-[var(--glassline)] bg-[var(--glass)] px-4 py-3 backdrop-blur-md backdrop-saturate-[1.4] md:sticky md:top-0">
      <div className="flex min-w-0 flex-1 items-center gap-2 md:flex-none"><b className="whitespace-nowrap text-[15px] font-bold tracking-[-0.02em]">Alex</b><span className="text-muted" aria-hidden="true">/</span><span className="whitespace-nowrap text-sm text-muted">{here}</span></div>
            <div className="order-last flex w-full flex-wrap items-center gap-2 text-xs md:order-none md:ml-auto md:w-auto">
        <Badge tone={mode === "live" ? "bad" : "info"}>{mode === "live" ? "LIVE" : "TEST"} mode</Badge>
        {killSwitch && <Badge tone="warn" title="The kill switch is on: nothing dials or texts">Kill switch ON</Badge>}
        {dialerOff && <Badge tone="neutral" title="DIALER_ENABLED is off: campaigns are paused">Dialer off</Badge>}
        </div>
      <div className="flex items-center gap-2"><Link href="/account" title="Account and password" className="text-xs text-muted hover:text-fg hover:no-underline">{username} <span className="hidden rounded-md bg-soft2 px-1.5 py-0.5 text-fg-secondary sm:inline">{role}</span></Link><ThemeToggle /><span className="md:hidden"><LogoutButton compact /></span></div>
    </div>
  );
}
