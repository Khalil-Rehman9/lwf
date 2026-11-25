import { and, desc, eq, ilike, or, sql as dsql } from "drizzle-orm";
import { db, schema } from "@/db";
import { REAL_LEAD } from "./queries";
import { can, type Permission, type Role } from "./rbac";
import { maskPhone } from "./mask";
import { fmtPT } from "./time";
import { guard } from "./actions-core";
import type { Session } from "./auth";

export type SearchKind = "page" | "lead" | "call";
export type SearchHit = { kind: SearchKind; id: string; title: string; sub: string; href: string };
export const SEARCH_MAX = 8; export const SEARCH_MIN_CHARS = 2; export const SEARCH_MAX_CHARS = 60;

const PAGES: { id: string; title: string; href: string; words: string; perm?: Permission }[] = [
  { id: "floor", title: "Floor", href: "/", words: "live now dashboard home" },
  { id: "calls", title: "Calls", href: "/calls", words: "call history recordings" },
  { id: "calendar", title: "Calendar", href: "/calendar", words: "bookings appointments availability" },
  { id: "leads", title: "Leads", href: "/leads", words: "homeowners upload import" },
  { id: "queue", title: "Calls to make", href: "/queue", words: "queue call backs callbacks" },
  { id: "campaigns", title: "Campaigns", href: "/campaigns", words: "campaign" },
  { id: "dnc", title: "Do not call", href: "/dnc", words: "dnc suppress opt out" },
  { id: "health", title: "Health", href: "/health", words: "alerts webhooks cron status", perm: "health_view" },
  { id: "qa", title: "QA checks", href: "/qa", words: "quality guardrails", perm: "qa_view" },
  { id: "settings", title: "Settings", href: "/settings", words: "safety kill switch hours integrations" },
  { id: "account", title: "Profile", href: "/account", words: "password sign-in account" },
];

/** Navigation pages the role may open that match the text (all of them when the text is empty). */
export function matchPages(q: string, role: Role | undefined): SearchHit[] {
  const t = q.trim().toLowerCase();
  return PAGES.filter((p) => (!p.perm || can(role, p.perm)) && (!t || `${p.title} ${p.words}`.toLowerCase().includes(t)))
    .map((p) => ({ kind: "page" as const, id: p.id, title: p.title, sub: "Go to page", href: p.href }));
}

/** Cap of 8: up to 3 pages, 4 leads, 2 calls first, then any unused room goes to leads, calls, pages in that order. */
export function mergeHits(pages: SearchHit[], leads: SearchHit[], calls: SearchHit[], max = SEARCH_MAX): SearchHit[] {
  const out = [...pages.slice(0, 3), ...leads.slice(0, 4), ...calls.slice(0, 2)];
  for (const extra of [leads.slice(4), calls.slice(2), pages.slice(3)]) for (const h of extra) if (out.length < max) out.push(h);
  return out.slice(0, max);
}

/** Trim, cap length, and split the digits: 5 digits is a ZIP, 4 or more digits also match the end of a phone number. */
export function parseQuery(raw: string) {
  const text = raw.trim().slice(0, SEARCH_MAX_CHARS); const digits = text.replace(/\D/g, "");
  const like = `%${text.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  return { text, like, digits, zip: digits.length === 5 && digits === text ? digits : null, phone: digits.length >= 4 && digits.length <= 11 };
}

/** One call: leads (name, address, ZIP, last digits) and recent calls (homeowner name), at most 8 hits with pages. Phone numbers come back masked. */
export async function quickSearch(s: Session, raw: string): Promise<SearchHit[]> {
  guard(s, "view");
  const q = parseQuery(typeof raw === "string" ? raw : "");
  const pages = matchPages(q.text, s.role);
  if (q.text.length < SEARCH_MIN_CHARS) return pages.slice(0, SEARCH_MAX);
  const leadMatch = or(ilike(schema.lead.ownerNames, q.like), ilike(schema.lead.address, q.like), ilike(schema.lead.city, q.like),
    q.zip ? eq(schema.lead.zip, q.zip) : undefined, q.phone ? dsql`${schema.lead.phoneE164} like ${`%${q.digits}`}` : undefined);
  const [leadRows, callRows] = await Promise.all([
    db.select({ id: schema.lead.id, name: schema.lead.ownerNames, city: schema.lead.city, zip: schema.lead.zip, phone: schema.lead.phoneE164 }).from(schema.lead).where(and(REAL_LEAD, leadMatch)).orderBy(schema.lead.ownerNames).limit(6),
    db.select({ id: schema.call.id, at: schema.call.createdAt, outcome: schema.call.outcome, status: schema.call.status, name: schema.lead.ownerNames }).from(schema.call).innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId))
      .where(and(eq(schema.call.isSeeded, false), ilike(schema.lead.ownerNames, q.like))).orderBy(desc(schema.call.createdAt)).limit(3),
  ]);
  const leads: SearchHit[] = leadRows.map((r) => ({ kind: "lead", id: r.id, title: r.name, sub: `${r.city} ${r.zip} · ${maskPhone(r.phone)}`, href: `/leads/${r.id}` }));
  const calls: SearchHit[] = callRows.map((r) => ({ kind: "call", id: r.id, title: r.name, sub: `Call · ${(r.outcome ?? r.status).replace(/_/g, " ")} · ${fmtPT(r.at)}`, href: `/calls/${r.id}` }));
  return mergeHits(pages, leads, calls);
}
