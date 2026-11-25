"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Activity, Phone, CalendarDays, Users, ListOrdered, Target, Ban, HeartPulse, ShieldCheck, SlidersHorizontal, Plug, LifeBuoy,
  Search, PanelLeft, ChevronRight, User, Settings2, Bell, KeyRound, LogOut, Menu, X, type LucideIcon,
} from "lucide-react";
import { Lockup, MarkTile } from "./logo";
import { isActive, type NavGroup, type NavKey } from "./nav-config";

const ICONS: Record<NavKey, LucideIcon> = {
  floor: Activity, calls: Phone, calendar: CalendarDays, leads: Users, queue: ListOrdered, campaigns: Target, dnc: Ban,
  health: HeartPulse, qa: ShieldCheck, settings: SlidersHorizontal, integrations: Plug, help: LifeBuoy,
};
const STORE_KEY = "rc-sidebar-collapsed";
const ic = { size: 16, strokeWidth: 1.5, "aria-hidden": true } as const;

export function Sidebar({ groups, footer, username, role }: { groups: NavGroup[]; footer: NavGroup; username: string; role: string }) {
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  // Saved choice wins; with none, start collapsed on narrow laptops/tablets (under 1100px) so the page keeps its width.
  useEffect(() => { let v: string | null = null; try { v = localStorage.getItem(STORE_KEY); } catch { /* storage blocked */ } setCollapsed(v ? v === "1" : window.innerWidth < 1100); }, []);
  useEffect(() => { setMobileOpen(false); }, [path]);
  const toggle = () => setCollapsed((c) => { const n = !c; try { localStorage.setItem(STORE_KEY, n ? "1" : "0"); } catch { /* not persisted */ } return n; });

  return (
    <aside aria-label="Sidebar" data-collapsed={collapsed || undefined}
      className={`relative z-20 flex flex-none flex-col gap-2.5 px-3 py-3.5 transition-[width] duration-arrive ease-standard max-md:w-full md:sticky md:top-0 md:h-screen ${collapsed ? "md:w-rc-sidebar-collapsed" : "md:w-rc-sidebar"}`}>
      <div className="relative flex min-h-11 items-center gap-2">
        <Link href="/" aria-label="Reconnect home" className={`rc-logo flex items-center px-1 max-md:min-h-11 ${collapsed ? "md:hidden" : ""}`}><Lockup /></Link>
        {collapsed && <Link href="/" aria-label="Reconnect home" className="rc-logo mx-auto hidden md:flex"><MarkTile size={40} animate /></Link>}
        <button type="button" onClick={toggle} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-pressed={collapsed} title="Collapse or expand"
          className="absolute -right-[25px] top-[9px] hidden h-[26px] w-[26px] items-center justify-center rounded-full bg-rc-surface text-rc-muted shadow-[0_0_0_1px_var(--rc-border),0_1px_2px_rgba(0,0,0,.05)] hover:text-rc-text md:flex">
          <PanelLeft size={14} strokeWidth={1.5} aria-hidden />
        </button>
        <button type="button" onClick={() => setMobileOpen((o) => !o)} aria-expanded={mobileOpen} aria-controls="rc-nav" aria-label="Menu"
          className="ml-auto flex size-11 items-center justify-center rounded-rc-control border border-rc-border bg-rc-surface md:hidden">
          {mobileOpen ? <X {...ic} /> : <Menu {...ic} />}
        </button>
      </div>

      <div id="rc-nav" className={`flex flex-1 flex-col gap-2.5 ${mobileOpen ? "" : "max-md:hidden"}`}>
        <QuickSearch collapsed={collapsed} />
        <nav aria-label="Main" className="flex flex-col gap-1">
          {groups.map((g, i) => (
            <div key={g.label ?? i} className="flex flex-col">
              {i > 0 && <hr className="mx-1.5 my-1 h-px border-0 bg-rc-border" />}
              {g.label && <span className={`px-2.5 pb-1 pt-1.5 text-xs text-rc-muted ${collapsed ? "md:sr-only" : ""}`}>{g.label}</span>}
              <div className="flex flex-col gap-0.5">{g.items.map((it) => <Item key={it.key} item={it} active={isActive(path, it.href)} collapsed={collapsed} />)}</div>
            </div>
          ))}
        </nav>
        <div className="flex-1" />
        <hr className="mx-1.5 my-1 h-px border-0 bg-rc-border" />
        <div className="flex flex-col gap-0.5">{footer.items.map((it) => <Item key={it.key} item={it} active={!it.href.includes("#") && isActive(path, it.href)} collapsed={collapsed} />)}</div>
        <hr className="mx-1.5 my-1 h-px border-0 bg-rc-border" />
        <AccountMenu username={username} role={role} collapsed={collapsed} />
      </div>
    </aside>
  );
}

function Item({ item, active, collapsed }: { item: NavGroup["items"][number]; active: boolean; collapsed: boolean }) {
  const Icon = ICONS[item.key];
  const dot = item.status === "ok" ? "bg-rc-success" : item.status === "warn" ? "bg-rc-warning" : item.count ? "bg-rc-ink" : null;
  const cls = `flex h-9 items-center gap-2.5 rounded-rc-control px-2.5 text-sm font-medium transition-colors duration-hover ease-standard hover:no-underline ${
    active ? "bg-rc-surface text-rc-text shadow-[0_0_0_1px_var(--rc-border),0_1px_2px_rgba(0,0,0,.04)]" : "text-rc-text-2 hover:bg-[rgba(17,17,17,.045)] hover:text-rc-text"
  } ${collapsed ? "md:w-11 md:justify-center md:self-center md:px-0" : ""}`;
  const body = (
    <>
      <span className="relative flex">
        <Icon {...ic} />
        {collapsed && dot && <span aria-hidden className={`absolute -right-[3px] -top-0.5 hidden h-[7px] w-[7px] rounded-full shadow-[0_0_0_2px_var(--rc-canvas)] md:block ${dot}`} />}
      </span>
      <span className={`flex-1 whitespace-nowrap ${collapsed ? "md:sr-only" : ""}`}>{item.label}</span>
      {item.status ? (
        <span className={`inline-flex items-center gap-[5px] text-[11px] font-semibold ${item.status === "ok" ? "text-rc-success-text" : "text-rc-warning-text"} ${collapsed ? "md:hidden" : ""}`}>
          <i className={`h-1.5 w-1.5 rounded-full ${item.status === "ok" ? "rc-live-dot bg-rc-success" : "bg-rc-warning"}`} />{item.status === "ok" ? "OK" : "Check"}
        </span>
      ) : item.count != null ? <span className={`font-mono text-xs tabular-nums text-rc-muted ${collapsed ? "md:hidden" : ""}`}>{item.count.toLocaleString("en-US")}</span> : null}
    </>
  );
  if (item.placeholder) return <span className={`${cls} cursor-default opacity-70`} title={`${item.label} (coming soon)`} aria-disabled="true">{body}</span>;
  return <Link href={item.href} title={item.label} aria-current={active ? "page" : undefined} className={cls}>{body}</Link>;
}

/** Quick search: results as you type (debounced, at most 8, numbers masked by the server). Arrow keys and Enter pick, Esc closes. Enter with no pick opens Leads filtered by the text. ⌘K / Ctrl+K focuses it. */
type Hit = { kind: "page" | "lead" | "call"; id: string; title: string; sub: string; href: string };
const KIND_LABEL = { page: "Page", lead: "Lead", call: "Call" } as const;
function QuickSearch({ collapsed }: { collapsed: boolean }) {
  const router = useRouter(); const ref = useRef<HTMLInputElement>(null); const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(""); const [open, setOpen] = useState(false); const [hits, setHits] = useState<Hit[]>([]); const [active, setActive] = useState(-1); const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); ref.current?.focus(); setOpen(true); } };
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", on); document.addEventListener("mousedown", away);
    return () => { window.removeEventListener("keydown", on); document.removeEventListener("mousedown", away); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const ctl = new AbortController(); setState("loading");
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(text.trim())}`, { signal: ctl.signal, cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: { hits: Hit[] }) => { setHits(j.hits); setActive(-1); setState("idle"); })
        .catch((e: Error) => { if (e.name !== "AbortError") { setHits([]); setState("error"); } });
    }, text.trim() ? 200 : 0);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [text, open]);
  const go = (href: string) => { setOpen(false); setText(""); ref.current?.blur(); router.push(href); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { if (open) { e.preventDefault(); setOpen(false); } return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); setOpen(true);
      if (hits.length) setActive((i) => (e.key === "ArrowDown" ? (i + 1) % hits.length : (i <= 0 ? hits.length : i) - 1));
    }
  };
  return (
    <div ref={box} className="relative" onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <form role="search" onSubmit={(e) => { e.preventDefault(); const h = hits[active]; const q = text.trim(); if (h) go(h.href); else if (q) go(`/leads?q=${encodeURIComponent(q)}`); }}
        className={`flex h-[38px] items-center gap-2.5 rounded-rc-control px-2.5 text-sm text-rc-muted hover:bg-[rgba(17,17,17,.045)] focus-within:ring-2 focus-within:ring-rc-ink ${collapsed ? "md:w-11 md:justify-center md:self-center md:px-0" : ""}`}>
        <Search {...ic} />
        <input ref={ref} type="text" value={text} onChange={(e) => { setText(e.target.value.slice(0, 60)); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} autoComplete="off" spellCheck={false}
          role="combobox" aria-expanded={open} aria-controls="rc-search-list" aria-autocomplete="list" aria-activedescendant={active >= 0 ? `rc-search-${active}` : undefined}
          placeholder="Quick search" aria-label="Quick search" className={`min-w-0 flex-1 border-0 bg-transparent text-rc-text outline-none placeholder:text-rc-text-2 ${collapsed ? "md:hidden" : ""}`} />
        <kbd className={`rounded border border-rc-border px-[5px] font-mono text-[11px] text-rc-muted ${collapsed ? "md:hidden" : ""}`}>⌘K</kbd>
      </form>
      {open && (
        <div className="rc-popover absolute left-0 top-[42px] z-40 w-[320px] max-w-[calc(100vw-24px)] rounded-rc-card bg-rc-surface p-1.5 shadow-rc-pop">
          <ul id="rc-search-list" role="listbox" aria-label="Search results" className="m-0 flex list-none flex-col gap-0.5 p-0">
            {hits.map((h, i) => (
              <li key={`${h.kind}-${h.id}`} id={`rc-search-${i}`} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => { e.preventDefault(); go(h.href); }}
                className={`flex cursor-pointer items-center gap-2.5 rounded-rc-control px-2 py-1.5 ${i === active ? "bg-rc-canvas" : ""}`}>
                <span className="w-9 flex-none font-mono text-[10px] uppercase tracking-wide text-rc-muted">{KIND_LABEL[h.kind]}</span>
                <span className="flex min-w-0 flex-1 flex-col leading-tight"><span className="truncate text-[13px] font-medium text-rc-text">{h.title}</span><span className="truncate text-xs text-rc-muted">{h.sub}</span></span>
              </li>
            ))}
          </ul>
          <p role="status" className={`px-2 py-1.5 text-xs text-rc-muted ${hits.length ? "sr-only" : ""}`}>
            {state === "error" ? "Search is unavailable. Try again." : state === "loading" && !hits.length ? "Searching…" : hits.length ? `${hits.length} results` : "No matches. Press Enter to search Leads."}
          </p>
        </div>
      )}
    </div>
  );
}

function AccountMenu({ username, role, collapsed }: { username: string; role: string; collapsed: boolean }) {
  const router = useRouter(); const ref = useRef<HTMLDetailsElement>(null); const [busy, setBusy] = useState(false);
  const initials = username.slice(0, 2).toUpperCase();
  useEffect(() => {
    const close = (e: MouseEvent | KeyboardEvent) => {
      const d = ref.current; if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, []);
  const mi = "flex h-[38px] items-center gap-2.5 rounded-rc-control px-2 text-sm text-rc-text hover:bg-rc-canvas hover:no-underline";
  return (
    <details ref={ref} className="relative">
      <summary className={`flex cursor-pointer list-none items-center gap-2.5 rounded-[10px] p-2 hover:bg-[rgba(17,17,17,.045)] [&::-webkit-details-marker]:hidden ${collapsed ? "md:justify-center md:p-1.5" : ""}`}>
        <span className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-full bg-rc-border text-xs font-semibold text-rc-text-2">{initials}</span>
        <span className={`flex min-w-0 flex-1 flex-col leading-tight ${collapsed ? "md:hidden" : ""}`}>
          <span className="truncate text-sm font-semibold text-rc-text">{username}</span><span className="font-mono text-xs text-rc-muted">{role}</span>
        </span>
        <ChevronRight {...ic} className={`text-rc-muted ${collapsed ? "md:hidden" : ""}`} />
      </summary>
      <div role="menu" className="rc-popover absolute bottom-0 z-30 flex w-[270px] flex-col gap-0.5 rounded-rc-card bg-rc-surface p-2.5 shadow-rc-pop max-md:bottom-full max-md:left-0 max-md:mb-2 md:left-[calc(100%+14px)]">
        <div className="flex items-center gap-2.5 border-b border-rc-track px-1.5 pb-3 pt-1.5">
          <span className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-full bg-rc-border text-xs font-semibold text-rc-text-2">{initials}</span>
          <span className="flex flex-col leading-snug"><span className="text-sm font-semibold">{username}</span><span className="font-mono text-xs text-rc-muted">role · {role}</span></span>
        </div>
        <Link role="menuitem" href="/account" className={mi}><User {...ic} className="text-rc-text-2" />Profile</Link>
        <span role="menuitem" aria-disabled="true" title="Coming soon" className={`${mi} cursor-default text-rc-muted hover:bg-transparent`}><Settings2 {...ic} />Preferences</span>
        <span role="menuitem" aria-disabled="true" title="Coming soon" className={`${mi} cursor-default text-rc-muted hover:bg-transparent`}><Bell {...ic} />Notifications</span>
        <Link role="menuitem" href="/account" className={mi}><KeyRound {...ic} className="text-rc-text-2" />Password &amp; sign-in</Link>
        <div className="my-1.5 h-px bg-rc-track" />
        <button role="menuitem" type="button" disabled={busy} className={`${mi} w-full text-left disabled:opacity-60`}
          onClick={async () => { setBusy(true); await fetch("/api/auth/logout", { method: "POST" }).catch(() => null); router.replace("/login"); router.refresh(); }}>
          <LogOut {...ic} className="text-rc-text-2" />{busy ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </details>
  );
}
