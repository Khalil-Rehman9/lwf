"use server";
import { createCampaign, pauseCampaign, resumeCampaign, stopCampaign, duplicateCampaign, eligiblePreview, skipCampaignLead, setCampaignPace, MAX_BULK } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { leadFiltersFromParams, leadIdsForFilters } from "@/lib/read-leads";
import type { Session } from "@/lib/auth";
import { run, str, bool, type ActionResult } from "./_util";

const list = (v: string) => v.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const filters = (fd: FormData) => {
  const vm = str(fd, "variantMode");
  return {
    zips: list(str(fd, "zips")), cities: str(fd, "cities").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean),
    variantMode: (vm === "A" || vm === "B" ? vm : "AB_alternate") as "A" | "B" | "AB_alternate",
    maxAttemptsPerLead: Number(str(fd, "maxAttempts") || 3), cellOnly: bool(fd, "cellOnly"), includeDoNotMail: !bool(fd, "excludeDoNotMail"),
  };
};
/** Optional whole number field: blank = no limit. */
const optInt = (fd: FormData, k: string) => { const v = str(fd, k).trim(); if (!v) return null; const n = Number(v); if (!Number.isInteger(n)) throw new InputError(`${k === "maxLines" ? "Max lines" : "Calls per minute"} must be a whole number.`); return n; };
const pace = (fd: FormData) => ({ maxLines: optInt(fd, "maxLines"), maxPerMinute: optInt(fd, "maxPerMinute") });
/** Bulk call: `leadIds` (comma list, picked on Leads) or `leadQuery` (the Leads URL filters, "all matching"). Neither = a ZIP/city campaign. */
async function bulkIds(s: Session, fd: FormData): Promise<string[] | undefined> {
  if (fd.has("leadQuery")) {
    const q = new URLSearchParams(str(fd, "leadQuery"));
    const f = leadFiltersFromParams((k) => q.get(k) ?? "");
    if (fd.has("leadLimit")) { // "Call next N": the first N callable leads in the table order
      const n = Number(str(fd, "leadLimit"));
      if (!Number.isInteger(n) || n < 1 || n > MAX_BULK) throw new InputError(`Pick between 1 and ${MAX_BULK.toLocaleString("en-US")} leads.`);
      const r = await leadIdsForFilters(s, { ...f, tab: "callable" }, n);
      if (r.ids.length === 0) throw new InputError("No callable leads match these filters.");
      return r.ids;
    }
    const r = await leadIdsForFilters(s, f, MAX_BULK + 1);
    if (r.total > MAX_BULK) throw new InputError(`That filter matches ${r.total.toLocaleString("en-US")} leads. Narrow it to ${MAX_BULK.toLocaleString("en-US")} or fewer.`);
    if (r.ids.length === 0) throw new InputError("No leads match these filters.");
    return r.ids;
  }
  if (!fd.has("leadIds")) return undefined;
  const ids = [...new Set(str(fd, "leadIds").split(",").map((x) => x.trim()).filter(Boolean))];
  if (ids.length === 0) throw new InputError("Select at least one lead.");
  if (ids.length > MAX_BULK) throw new InputError(`Select ${MAX_BULK.toLocaleString("en-US")} leads or fewer.`);
  return ids;
}
export type PreviewData = { matching: number; eligible: number; skipped: Record<string, number> };
export async function previewCampaignAction(fd: FormData): Promise<ActionResult<PreviewData>> {
  return run(async (s) => ({ data: await eligiblePreview(s, { ...filters(fd), leadIds: await bulkIds(s, fd) }) }), { revalidate: false });
}
export async function createCampaignAction(fd: FormData): Promise<ActionResult<{ id: string }>> {
  return run(async (s) => {
    const c = await createCampaign(s, { name: str(fd, "name"), ...filters(fd), ...pace(fd), leadIds: await bulkIds(s, fd), start: bool(fd, "start") });
    return { message: c.status === "running" ? `Calling ${c.leads} lead${c.leads === 1 ? "" : "s"}.` : "Campaign created.", data: { id: c.id } };
  });
}
/** Campaign detail → Pace: change max lines / calls per minute. */
export async function campaignPaceAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { await setCampaignPace(s, str(fd, "id"), pace(fd)); return { message: "Pace saved. It applies from the next minute." }; });
}
export async function campaignStatusAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const id = str(fd, "id"); const op = str(fd, "op");
    if (op === "pause") await pauseCampaign(s, id); else if (op === "resume") await resumeCampaign(s, id); else if (op === "stop") await stopCampaign(s, id); else if (op === "duplicate") await duplicateCampaign(s, id);
    else throw new InputError("Unknown campaign action.");
    return { message: op === "duplicate" ? "Duplicated as a draft." : `Campaign ${op}d.`.replace("stopd", "stopped") };
  });
}
/** Calls to make → Skip one pending lead in one campaign. */
export async function skipQueueAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { const r = await skipCampaignLead(s, str(fd, "campaignId"), str(fd, "leadId")); return { message: r.skipped ? "Skipped." : "Already called or skipped." }; });
}
