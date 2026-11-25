"use server";
import { createCampaign, pauseCampaign, resumeCampaign, stopCampaign, duplicateCampaign, eligiblePreview, skipCampaignLead } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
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
export type PreviewData = { matching: number; eligible: number; skipped: Record<string, number> };
export async function previewCampaignAction(fd: FormData): Promise<ActionResult<PreviewData>> {
  return run(async (s) => ({ data: await eligiblePreview(s, filters(fd)) }), { revalidate: false });
}
export async function createCampaignAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { await createCampaign(s, { name: str(fd, "name"), ...filters(fd), start: bool(fd, "start") }); return { message: "Campaign created." }; });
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
