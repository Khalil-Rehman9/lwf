import Papa from "papaparse";
import ExcelJS from "exceljs";
import { and, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { toE164 } from "./phone";
import { firstNamesFrom } from "./names";
import { dncSet } from "./dnc";
import { maskPhone } from "./mask";
import { maskPhonesInText } from "./util";
import { can, ForbiddenError } from "./rbac";
import type { Session } from "./auth";
import { audit } from "./audit";
import { getTwilio } from "./twilio";

export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_ROWS = 50_000;
export const FIELDS = ["ownerNames", "phone", "altPhone", "address", "city", "state", "zip", "propertyType", "yearBuilt", "avm", "totalDebt", "equity", "ltv", "firstRate", "lender", "doNotMail", "phoneType"] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, string | null>>;

const ALIASES: Record<Field, string[]> = {
  ownerNames: ["ownernamesformatted", "ownernameformatted", "name", "owner", "ownername", "ownernames", "owners", "homeowner", "fullname", "contactname"],
  phone: ["phone", "mobile", "cell", "phone1", "cellphone", "mobilephone", "phonenumber", "primaryphone", "phone1number", "ownerphone"],
  altPhone: ["phone2", "altphone", "alternatephone", "phone3", "secondaryphone", "homephone", "otherphone"],
  address: ["address", "situs", "situsaddress", "propertyaddress", "streetaddress", "street"],
  city: ["city", "situscity", "propertycity"], state: ["state", "st", "situsstate"], zip: ["zip", "zipcode", "postal", "postalcode", "situszip", "zip5"],
  propertyType: ["propertytype", "detailedpropertytype", "type", "landuse", "countylanduse"], yearBuilt: ["yearbuilt", "year", "builtyear"],
  avm: ["avm", "avmvalue", "value", "estimatedvalue", "estvalue", "homevalue", "marketvalue"],
  totalDebt: ["debt", "totaldebt", "balance", "totalbalance", "mortgagebalance", "loanbalance", "totalloanbalance"],
  equity: ["equity", "equityvalue", "estimatedequity", "availableequity", "equityamount"], ltv: ["ltv", "currentltv", "loantovalue", "combinedltv", "cltv"],
  firstRate: ["rate", "firstrate", "interestrate", "1strate", "firstmortgagerate", "firstlienrate", "1stmortgageinterestrate"], lender: ["lender", "lendername", "firstlender", "mortgagelender", "1stmortgagelendernamecurrent"],
  doNotMail: ["donotmail", "dnm", "nomail"], phoneType: ["phonetype", "phonenumbertype", "linetype", "phone1type", "linetypeintelligence"],
};
const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

export type Parsed = { headers: string[]; rows: Record<string, string>[] };
const cellText = (v: ExcelJS.CellValue): string => {
  if (v == null) return "";
  if (typeof v === "object") {
    const o = v as unknown as Record<string, unknown>;
    if ("result" in o) return cellText(o.result as ExcelJS.CellValue);
    if ("text" in o) return String(o.text);
    if ("richText" in o) return (o.richText as { text: string }[]).map((t) => t.text).join("");
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return "";
  }
  return String(v);
};

export async function parseLeadFile(buf: Buffer | Uint8Array, filename: string): Promise<Parsed> {
  if (buf.byteLength > MAX_BYTES) throw new ImportError("file_too_large");
  const lower = filename.toLowerCase();
  if (lower.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf as never); } catch { throw new ImportError("unreadable_file"); }
    const ws = wb.worksheets[0];
    if (!ws) throw new ImportError("empty_file");
    let hr = 1; // header row: skip a title row above it (one filled cell)
    while (hr < 4 && ws.getRow(hr).cellCount > 0 && (ws.getRow(hr).values as unknown[]).filter((v) => cellText(v as ExcelJS.CellValue).trim()).length <= 1) hr++;
    const headers: string[] = []; ws.getRow(hr).eachCell({ includeEmpty: true }, (c, i) => { headers[i - 1] = cellText(c.value).trim(); });
    const rows: Record<string, string>[] = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (n <= hr || rows.length >= MAX_ROWS) return;
      const o: Record<string, string> = {}; headers.forEach((h, i) => { if (h) o[h] = cellText(row.getCell(i + 1).value).trim(); });
      if (Object.values(o).some(Boolean)) rows.push(o);
    });
    return { headers: headers.filter(Boolean), rows };
  }
  if (lower.endsWith(".csv")) {
    let text = Buffer.from(buf).toString("utf8").replace(/^\uFEFF/, "");
    // Spreadsheet exports (Numbers, title-company tools) can put a title like "Table 1,,,," above the header: skip lines with one filled cell.
    for (let i = 0; i < 3; i++) {
      const nl = text.indexOf("\n"); if (nl < 0) break;
      const first = Papa.parse<string[]>(text.slice(0, nl)).data[0] ?? [];
      if (first.filter((c) => String(c).trim()).length > 1) break;
      text = text.slice(nl + 1);
    }
    const r = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim() });
    if (r.errors.some((e) => e.type === "Delimiter" && r.data.length === 0)) throw new ImportError("empty_file");
    return { headers: (r.meta.fields ?? []).filter(Boolean), rows: r.data.slice(0, MAX_ROWS).map((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v ?? "").trim()]))) };
  }
  throw new ImportError("unsupported_file_type");
}
export class ImportError extends Error { constructor(public code: string) { super(code); } }

export function autoMap(headers: string[]): Mapping {
  const m: Mapping = {}; const used = new Set<string>();
  for (const f of FIELDS) {
    let hit: string | undefined; // alias order is the priority: "Owner Name(s) Formatted" beats "Owner Names" ("Last, First; …")
    for (const al of ALIASES[f]) { hit = headers.find((h) => !used.has(h) && key(h) === al); if (hit) break; }
    if (hit) { m[f] = hit; used.add(hit); } else m[f] = null;
  }
  return m;
}

const SUFFIX = { k: 1e3, m: 1e6, b: 1e9 } as const;
const num = (v: string | undefined): number | null => {
  if (v == null || v === "") return null;
  const t = String(v).replace(/[$,%\s]/g, ""); const sfx = /^(-?\d*\.?\d+)([kmb])$/i.exec(t);
  const n = sfx ? Number(sfx[1]) * SUFFIX[sfx[2].toLowerCase() as keyof typeof SUFFIX] : Number(t); return Number.isFinite(n) ? n : null;
};
/** Largest values the columns can hold with room to spare (bigint, integer, real); anything bigger is a typo, not data. */
const LIMITS = { money: 1e11, ltv: 1e4, rate: 100 } as const;
const STATES: Record<string, string> = Object.fromEntries(Object.entries({
  AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california", CO: "colorado", CT: "connecticut", DE: "delaware", DC: "district of columbia", FL: "florida", GA: "georgia", HI: "hawaii", ID: "idaho", IL: "illinois", IN: "indiana", IA: "iowa",
  KS: "kansas", KY: "kentucky", LA: "louisiana", ME: "maine", MD: "maryland", MA: "massachusetts", MI: "michigan", MN: "minnesota", MS: "mississippi", MO: "missouri", MT: "montana", NE: "nebraska", NV: "nevada", NH: "new hampshire", NJ: "new jersey",
  NM: "new mexico", NY: "new york", NC: "north carolina", ND: "north dakota", OH: "ohio", OK: "oklahoma", OR: "oregon", PA: "pennsylvania", RI: "rhode island", SC: "south carolina", SD: "south dakota", TN: "tennessee", TX: "texas", UT: "utah", VT: "vermont",
  VA: "virginia", WA: "washington", WV: "west virginia", WI: "wisconsin", WY: "wyoming",
}).map(([code, name]) => [name, code]));
/** "New York" -> NY, "ny" -> NY; null when the text is not a state. */
const stateCode = (raw: string): string | null => {
  const t = raw.trim().toLowerCase().replace(/\./g, "");
  if (STATES[t]) return STATES[t];
  return /^[a-z]{2}$/.test(t) && Object.values(STATES).includes(t.toUpperCase()) ? t.toUpperCase() : null;
};
export const normalizeAddress = (a: string) => a.toLowerCase().replace(/[.,#]/g, " ").replace(/\s+/g, " ").trim();
const truthy = (v: string | undefined) => /^(y|yes|true|1|x)$/i.test((v ?? "").trim());

export type ReportCounts = { total: number; added: number; duplicate: number; invalidPhone: number; invalidValue: number; dnc: number; warnings: number };
export type Rejected = { row: number; reason: "invalid_phone" | "invalid_value" | "duplicate_in_file" | "duplicate_existing" | "dnc"; data: Record<string, string> };
export type NormalizedLead = typeof schema.lead.$inferInsert;
export type ImportPlan = { report: ReportCounts; leads: NormalizedLead[]; rejected: Rejected[]; nationalDncChecked: boolean };

/** Hook for the National Do Not Call Registry scrub. Phase 2: returns "not checked" until a provider/subscription is wired. */
export async function scrubNationalDnc(numbers: string[]): Promise<{ checked: boolean; hits: Set<string> }> {
  void numbers; return { checked: false, hits: new Set() };
}

function normalizeRow(raw: Record<string, string>, m: Mapping, filename: string): { lead?: NormalizedLead; invalid?: true; invalidValue?: true } {
  const g = (f: Field) => { const h = m[f]; return h ? (raw[h] ?? "").trim() : ""; };
  const phone = toE164(g("phone"));
  if (!phone) return { invalid: true };
  const owners = g("ownerNames");
  const warnings: string[] = [];
  let avm = num(g("avm")); let debt = num(g("totalDebt")); let equity = num(g("equity")); let ltv: number | null = null;
  const ltvRaw = g("ltv"); const rate = num(g("firstRate")); const year = num(g("yearBuilt"));
  if (ltvRaw) { const n = num(ltvRaw); if (n != null) ltv = !ltvRaw.includes("%") && n <= 1.5 ? n * 100 : n; }
  if ([avm, debt, equity].some((v) => v != null && Math.abs(v) > LIMITS.money) || (ltv != null && Math.abs(ltv) > LIMITS.ltv) || (rate != null && Math.abs(rate) > LIMITS.rate) || (year != null && (year < 1000 || year > 2200))) return { invalidValue: true };
  // A negative value or rate is a data error: keep it out of the store and say so.
  if ((avm != null && avm < 0) || (debt != null && debt < 0) || (rate != null && rate < 0)) warnings.push("negative_value");
  if (avm != null && avm < 0) avm = null;
  if (debt != null && debt < 0) debt = null;
  if (avm == null) warnings.push("missing_avm");
  if (equity == null && avm != null && debt != null) equity = avm - debt;
  const computedLtv = avm && debt != null && avm > 0 ? (debt / avm) * 100 : null;
  if (ltv == null && computedLtv != null) ltv = Math.round(computedLtv * 10) / 10;
  if (avm != null && equity != null && equity > avm) warnings.push("equity_gt_avm");
  if (ltv != null && computedLtv != null && Math.abs(ltv - computedLtv) > 1) warnings.push("ltv_mismatch");
  if ((ltv != null && ltv > 100) || (computedLtv != null && computedLtv > 100)) warnings.push("ltv_over_100");
  if (m.firstRate && (rate == null || rate < 0)) warnings.push("missing_first_rate"); // a file with no rate column is not a data problem
  const alt = (g("altPhone").split(/[;,|]/).map((x) => toE164(x.trim())).filter((x): x is string => !!x && x !== phone));
  const pt = g("phoneType").toLowerCase();
  const zip = (g("zip").match(/\d{5}/)?.[0]) ?? "";
  const stateRaw = g("state").trim(); const known = stateRaw ? stateCode(stateRaw) : "CA";
  if (!known) warnings.push("unknown_state");
  const state = known ?? "CA";
  if (!g("address")) warnings.push("missing_address");
  return {
    lead: {
      sourceFile: filename, ownerNames: owners, firstNames: firstNamesFrom(owners), address: g("address"), city: g("city"), state, zip,
      propertyType: g("propertyType") || null, yearBuilt: year ? Math.trunc(year) : null, phoneE164: phone,
      phoneType: /cell|mobile|wireless/.test(pt) ? "cell" : /land|voip|fixed/.test(pt) ? "landline" : "unknown", altPhones: alt,
      avm: avm != null ? Math.round(avm) : null, totalDebt: debt != null ? Math.round(debt) : null, equity: equity != null ? Math.round(equity) : null, ltv, firstRate: rate != null && rate >= 0 ? rate : null, lender: g("lender") || null,
      doNotMail: truthy(g("doNotMail")) || /^exclude/i.test(g("doNotMail")), suppressed: false, consent: false, approved: false, dataWarnings: warnings, status: "new",
    },
  };
}

/** Pure-ish dry run: normalize, dedupe in file and against DB, DNC check. Writes nothing. */
export async function planImport(parsed: Parsed, mapping: Mapping, filename: string): Promise<ImportPlan> {
  if (!mapping.phone) throw new ImportError("phone_column_required");
  const report: ReportCounts = { total: parsed.rows.length, added: 0, duplicate: 0, invalidPhone: 0, invalidValue: 0, dnc: 0, warnings: 0 };
  const rejected: Rejected[] = []; const candidates: { lead: NormalizedLead; rowNo: number; raw: Record<string, string> }[] = [];
  parsed.rows.forEach((raw, i) => {
    const n = normalizeRow(raw, mapping, filename);
    if (n.invalidValue) { report.invalidValue++; rejected.push({ row: i + 2, reason: "invalid_value", data: raw }); return; }
    if (!n.lead) { report.invalidPhone++; rejected.push({ row: i + 2, reason: "invalid_phone", data: raw }); return; }
    candidates.push({ lead: n.lead, rowNo: i + 2, raw });
  });
  const phones = [...new Set(candidates.map((c) => c.lead.phoneE164))];
  const existing = new Set<string>();
  for (let i = 0; i < phones.length; i += 1000) {
    const rows = await db.select({ p: schema.lead.phoneE164, a: schema.lead.address }).from(schema.lead).where(inArray(schema.lead.phoneE164, phones.slice(i, i + 1000)));
    for (const r of rows) existing.add(`${r.p}|${normalizeAddress(r.a)}`);
  }
  const dncNums = await dncSet(phones);
  const scrub = await scrubNationalDnc(phones);
  const seen = new Set<string>(); const leads: NormalizedLead[] = [];
  for (const c of candidates) {
    const k = `${c.lead.phoneE164}|${normalizeAddress(c.lead.address)}`;
    if (dncNums.has(c.lead.phoneE164) || scrub.hits.has(c.lead.phoneE164)) { report.dnc++; rejected.push({ row: c.rowNo, reason: "dnc", data: c.raw }); continue; }
    if (existing.has(k)) { report.duplicate++; rejected.push({ row: c.rowNo, reason: "duplicate_existing", data: c.raw }); continue; }
    if (seen.has(k)) { report.duplicate++; rejected.push({ row: c.rowNo, reason: "duplicate_in_file", data: c.raw }); continue; }
    seen.add(k);
    if (c.lead.dataWarnings && c.lead.dataWarnings.length) report.warnings++;
    leads.push(c.lead);
  }
  // optional line-type lookup (costs money, cached on the lead by only running for unknowns on commit)
  report.added = leads.length;
  return { report, leads, rejected, nationalDncChecked: scrub.checked };
}

export function rejectedCsv(rejected: Rejected[]): string {
  if (rejected.length === 0) return "";
  const cols = [...new Set(rejected.flatMap((r) => Object.keys(r.data)))];
  // Full numbers only leave through the audited Show number action, so every cell is masked, including ones the mapping never read (second phone columns).
  const esc = (v: string) => { const m = maskPhonesInText(v); return /^[=+\-@\t\r]/.test(m) ? `'${m}` : m; };
  return Papa.unparse({ fields: ["row", "reason", ...cols], data: rejected.map((r) => [String(r.row), r.reason, ...cols.map((c) => esc(r.data[c] ?? ""))]) });
}

function need(s: Session) { if (!can(s.role, "leads_manage")) throw new ForbiddenError("leads_manage"); }

export type SkippedRow = { row: number; name: string; reason: Rejected["reason"] };
export type PreviewResult = {
  headers: string[]; mapping: Mapping; sample: Record<string, string | number | null>[]; report: ReportCounts; warningsSample: string[];
  /** Review step: skipped rows by reason, and the first rows with the homeowner name only (no phone numbers). */ skippedReasons: Partial<Record<Rejected["reason"], number>>; skipped: SkippedRow[]; nationalDncChecked: boolean;
};
/** Preview: auto-map (or user mapping), first 20 rows normalized with masked phones, full dry-run counts. */
export async function previewImport(s: Session, buf: Buffer | Uint8Array, filename: string, mapping?: Mapping): Promise<PreviewResult> {
  need(s);
  const parsed = await parseLeadFile(buf, filename);
  const m = { ...autoMap(parsed.headers), ...(mapping ?? {}) };
  const plan = await planImport(parsed, m, filename);
  return {
    headers: parsed.headers, mapping: m, report: plan.report, warningsSample: [...new Set(plan.leads.flatMap((l) => l.dataWarnings ?? []))],
    sample: plan.leads.slice(0, 20).map((l) => ({ ownerNames: l.ownerNames, firstNames: (l.firstNames ?? []).join(" "), phone: maskPhone(l.phoneE164), address: l.address, city: l.city, zip: l.zip, avm: l.avm ?? null, equity: l.equity ?? null, ltv: l.ltv ?? null, warnings: (l.dataWarnings ?? []).join(",") })),
    skippedReasons: plan.rejected.reduce<Partial<Record<Rejected["reason"], number>>>((a, r) => ({ ...a, [r.reason]: (a[r.reason] ?? 0) + 1 }), {}),
    skipped: plan.rejected.slice().sort((a, b) => a.row - b.row).slice(0, 50).map((r) => ({ row: r.row, name: (m.ownerNames ? r.data[m.ownerNames] : "")?.trim() || "(no name)", reason: r.reason })),
    nationalDncChecked: plan.nationalDncChecked,
  };
}

/** Commit in batches inside one transaction; unique index (phone, address) is the final dedupe guard. Stores ImportBatch with report and rejected CSV. */
export async function commitImport(s: Session, buf: Buffer | Uint8Array, filename: string, mapping?: Mapping) {
  need(s);
  const parsed = await parseLeadFile(buf, filename);
  const m = { ...autoMap(parsed.headers), ...(mapping ?? {}) };
  const plan = await planImport(parsed, m, filename);
  if (process.env.TWILIO_LOOKUP_ENABLED === "true") {
    const tw = getTwilio();
    for (const l of plan.leads) if (l.phoneType === "unknown") l.phoneType = await tw.lookupLineType(l.phoneE164);
  }
  return db.transaction(async (tx) => {
    let added = 0;
    for (let i = 0; i < plan.leads.length; i += 500) {
      const batch = plan.leads.slice(i, i + 500);
      const ins = await tx.insert(schema.lead).values(batch).onConflictDoNothing().returning({ id: schema.lead.id });
      added += ins.length;
    }
    const race = plan.leads.length - added; // lost a race on the unique index
    const report = { ...plan.report, added, duplicate: plan.report.duplicate + race };
    const csv = rejectedCsv(plan.rejected);
    const [batch] = await tx.insert(schema.importBatch).values({ filename, actor: s.username, mapping: m as never, report: report as never, rejectedCsv: csv || null }).returning({ id: schema.importBatch.id });
    await audit(s.username, "leads.import", `import_batch:${batch.id}`, null, report, tx);
    return { batchId: batch.id, report, hasRejected: csv.length > 0, nationalDncChecked: plan.nationalDncChecked };
  });
}
/** Review step download before import: the skipped rows of this file with their original columns plus a reason column. Writes nothing. */
export async function previewRejectedCsv(s: Session, buf: Buffer | Uint8Array, filename: string, mapping?: Mapping): Promise<string> {
  need(s);
  const parsed = await parseLeadFile(buf, filename);
  const plan = await planImport(parsed, { ...autoMap(parsed.headers), ...(mapping ?? {}) }, filename);
  return rejectedCsv(plan.rejected);
}
export async function getRejectedCsv(s: Session, batchId: string): Promise<string | null> {
  need(s);
  const [b] = await db.select({ c: schema.importBatch.rejectedCsv }).from(schema.importBatch).where(and(inArray(schema.importBatch.id, [batchId])));
  return b?.c ?? null;
}
