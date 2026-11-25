"use client";
/** Second menu (handoff: detail screens). 300px white column between the sidebar and the main panel; collapses to a thin strip (saved per screen). Hidden under 1100px, where the page's own back link is enough. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Search, Table2 } from "lucide-react";

export type MenuItem = { id: string; href: string; name: string; sub: string; dot: "live" | "warning" | "success" | "danger" | "neutral"; tags?: string[] };
/** A chip shows the listed groups (null = all) and, with `tag`, only items carrying that tag. */
export type MenuChip = { key: string; label: string; groups: string[] | null; tag?: string };
export type MenuGroup = { key: string; label: string; dot: MenuItem["dot"]; items: MenuItem[] };
const DOT: Record<MenuItem["dot"], string> = { live: "var(--rc-ink)", warning: "var(--rc-warning)", success: "var(--rc-success)", danger: "var(--rc-danger)", neutral: "var(--rc-text-faint)" };
const SHOW = 3;

export function SecondMenu({ storeKey, title, count, chips, groups, activeId, searchLabel, footer, header, primary, limit = SHOW }: {
  storeKey: string; title: string; count: number; chips: MenuChip[]; groups: MenuGroup[]; activeId?: string; searchLabel: string; footer?: ReactNode;
  /** Replaces the title row (the hide button stays). */ header?: ReactNode; /** Primary action under the title. */ primary?: ReactNode;
  /** Items shown per group before "Show N more". */ limit?: number;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [chip, setChip] = useState(chips[0]?.key); const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({}); const [more, setMore] = useState<Record<string, boolean>>({});
  const key = `rc-second-${storeKey}`;
  useEffect(() => { try { setCollapsed(localStorage.getItem(key) === "1"); } catch { /* storage blocked */ } }, [key]);
  const toggle = () => setCollapsed((c) => { const n = !c; try { localStorage.setItem(key, n ? "1" : "0"); } catch { /* not saved */ } return n; });
  const cur = chips.find((c) => c.key === chip); const allowed = cur?.groups ?? null; const tag = cur?.tag;
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return groups.filter((g) => !allowed || allowed.includes(g.key)).map((g) => ({ ...g, items: g.items.filter((i) => (!tag || i.tags?.includes(tag)) && (!t || i.name.toLowerCase().includes(t))) }));
  }, [groups, allowed, tag, q]);
  const counts = (c: MenuChip) => groups.filter((g) => !c.groups || c.groups.includes(g.key)).reduce((a, g) => a + g.items.filter((i) => !c.tag || i.tags?.includes(c.tag)).length, 0);

  if (collapsed) return (
    <aside aria-label={`${title} menu`} className="hidden w-11 shrink-0 flex-col items-center gap-2 rounded-rc-panel border border-rc-border bg-rc-surface py-3 min-[1100px]:flex">
      <button type="button" onClick={toggle} aria-label={`Show ${title.toLowerCase()} menu`} title="Show menu" className="flex size-8 items-center justify-center rounded-rc-control text-rc-text-2 hover:bg-rc-canvas hover:text-rc-text"><PanelLeftOpen className="size-4" aria-hidden="true" /></button>
      <span className="rc-num text-xs text-rc-muted [writing-mode:vertical-rl]">{title} · {count}</span>
    </aside>
  );
  return (
    <aside aria-label={`${title} menu`} className="sticky top-2 hidden max-h-[calc(100vh-16px)] w-[var(--rc-second-menu)] shrink-0 flex-col overflow-hidden rounded-rc-panel border border-rc-border bg-rc-surface min-[1100px]:flex">
      <div className="flex items-center gap-2 px-3.5 pb-2 pt-3.5">
        {header ?? <h2 className="m-0 flex-1 text-base font-semibold">{title} <span className="rc-num text-xs font-normal text-rc-muted">{count}</span></h2>}
        <button type="button" onClick={toggle} aria-label={`Hide ${title.toLowerCase()} menu`} title="Hide menu" className="flex size-8 items-center justify-center rounded-rc-control text-rc-text-2 hover:bg-rc-canvas hover:text-rc-text"><PanelLeftClose className="size-4" aria-hidden="true" /></button>
      </div>
      <div className="flex flex-col gap-2.5 px-3.5 pb-2.5">
        {primary}
        <label className="flex h-9 items-center gap-2 rounded-full bg-rc-subtle px-3 focus-within:ring-2 focus-within:ring-rc-ink">
          <Search className="size-3.5 shrink-0 text-rc-muted" aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchLabel} aria-label={searchLabel} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-rc-faint" />
        </label>
        <div role="tablist" aria-label="Show" className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <button key={c.key} type="button" role="tab" aria-selected={chip === c.key} onClick={() => setChip(c.key)}
              className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[13px] ${chip === c.key ? "border-rc-ink bg-rc-ink font-semibold text-rc-on-ink" : "border-rc-border bg-rc-surface font-medium hover:bg-rc-canvas"}`}>
              {c.label}<span className={`rc-num text-xs ${chip === c.key ? "text-rc-dark-muted" : "text-rc-muted"}`}>{counts(c)}</span>
            </button>
          ))}
        </div>
      </div>
      <nav aria-label={title} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {shown.every((g) => g.items.length === 0) && <p className="px-2 py-6 text-center text-[13px] text-rc-muted">{q ? "No matches." : "Nothing here."}</p>}
        {shown.filter((g) => g.items.length > 0).map((g) => {
          const isOpen = open[g.key] ?? true; const all = more[g.key] || q.trim() !== "";
          const items = all ? g.items : g.items.slice(0, limit);
          return (
            <section key={g.key} className="mt-1.5">
              <button type="button" onClick={() => setOpen((o) => ({ ...o, [g.key]: !isOpen }))} aria-expanded={isOpen}
                className="flex w-full items-center gap-2 rounded-rc-control px-1.5 py-1.5 text-left text-sm font-semibold hover:bg-rc-canvas">
                <ChevronDown className={`size-3.5 text-rc-muted transition-transform ${isOpen ? "" : "-rotate-90"}`} aria-hidden="true" />
                <span className="size-[7px] rounded-full" style={{ background: DOT[g.dot] }} aria-hidden="true" />
                <span className="flex-1">{g.label}</span><span className="rc-num text-xs font-normal text-rc-muted">{g.items.length}</span>
              </button>
              {isOpen && (
                <ul className="m-0 list-none p-0">
                  {items.map((i) => (
                    <li key={i.id}>
                      <Link href={i.href} aria-current={i.id === activeId ? "page" : undefined}
                        className={`flex gap-2.5 rounded-[10px] px-2.5 py-2 no-underline hover:bg-rc-canvas hover:no-underline ${i.id === activeId ? "bg-rc-subtle" : ""}`}>
                        <span className={`mt-[6px] size-[7px] shrink-0 rounded-[2px] ${i.dot === "live" ? "animate-[rc-breathe_1.6s_ease-in-out_infinite]" : ""}`} style={{ background: DOT[i.dot] }} aria-hidden="true" />
                        <span className="min-w-0"><span className="block truncate text-sm text-rc-text">{i.name}</span><span className="block truncate text-xs text-rc-muted">{i.sub}</span></span>
                      </Link>
                    </li>
                  ))}
                  {!all && g.items.length > limit && <li><button type="button" onClick={() => setMore((m) => ({ ...m, [g.key]: true }))} className="ml-6 mt-1 h-7 rounded-full bg-rc-subtle px-3 text-[13px] font-medium hover:bg-rc-canvas">Show {g.items.length - limit} more</button></li>}
                </ul>
              )}
            </section>
          );
        })}
      </nav>
      {footer && <div className="flex flex-col gap-2 border-t border-rc-border p-3">{footer}</div>}
    </aside>
  );
}

export const MenuFooterLink = ({ href, children, count, icon }: { href: string; children: ReactNode; count?: number; icon?: ReactNode }) => (
  <Link href={href} className="flex h-10 items-center gap-2.5 rounded-full border border-rc-border px-3.5 text-sm text-rc-text no-underline hover:bg-rc-canvas hover:no-underline [&_svg]:size-4 [&_svg]:text-rc-text-2">
    {icon ?? <Table2 aria-hidden="true" />}<span className="flex-1">{children}</span>{count != null && <span className="rc-num text-xs text-rc-muted">{count}</span>}
  </Link>
);
