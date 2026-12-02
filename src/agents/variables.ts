import { firstNamesFrom } from "@/lib/names";
import { confirmationText } from "@/lib/time";

export const LO_NAME = "Tal Topel";
/** Spoken form: the voice mashed "Tal Topel" into one word, so the scripts say "Tal" and keep the full name for the voicemail. */
export const LO_FIRST_NAME = "Tal";
export const COMPANY = "Light Work Finance";
export type DynamicVars = Record<string, string | boolean>;
/** Every variable the prompts reference. Always sent, empty string when unknown (except homeowner_first_name, which is "there" so the greeting never reads "Hi , this is Jessica"). AVM, equity, lender and rates are deliberately NOT included. */
export const VARIABLE_NAMES = ["homeowner_first_name", "homeowner_full_name", "city", "lo_name", "lo_first_name", "company", "variant", "offered_slots", "callback_number", "dialed_last4", "is_test"] as const;

const ENTITY = /\b(trust|family|living|revocable|rlt|fmtr|irrevocable|estate|llc|inc|ttee|trustee|trustees)\b/gi;
export function fullNameFrom(ownerNames: string): string {
  const first = ownerNames.split(/\s*(?:&|;|\/|\band\b)\s*/i)[0] ?? "";
  const cleaned = first.replace(ENTITY, " ").replace(/\b(the|of|dated)\b/gi, " ").replace(/[^A-Za-z' -]/g, " ").split(/\s+/).filter(Boolean);
  return cleaned.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}
/** Slots are passed as readable text plus the id the book_appointment tool expects. */
export function offeredSlotsText(slots: Date[]): string {
  if (slots.length === 0) return "";
  return slots.map((d, i) => `Option ${i + 1}: ${confirmationText(d)} (slot_id ${d.toISOString()})`).join("; ");
}
/**
 * Last four digits of the number being dialed, spaced so the voice reads them one by one ("4 1 2 3"). Empty for a simulation or an unknown number.
 * Lets the agent say "I'll send it to this number, the one ending in 4 1 2 3" instead of asking the homeowner to read their own number out (the live-call bug of 2026-12-01).
 */
export function dialedLast4(dialed: string | null | undefined): string {
  const d = (dialed ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-4).split("").join(" ") : "";
}
export function buildDynamicVariables(i: { ownerNames: string; firstNames?: string[]; city: string; variant: "A" | "B"; slots: Date[]; callbackNumber: string; isTest: boolean; dialedNumber?: string | null }): DynamicVars {
  const firstNames = i.firstNames ?? firstNamesFrom(i.ownerNames);
  return {
    homeowner_first_name: firstNames[0]?.trim() || "there", homeowner_full_name: fullNameFrom(i.ownerNames), city: i.city ?? "", lo_name: LO_NAME, lo_first_name: LO_FIRST_NAME, company: COMPANY,
    variant: i.variant, offered_slots: offeredSlotsText(i.slots), callback_number: i.callbackNumber ?? "", dialed_last4: dialedLast4(i.dialedNumber), is_test: i.isTest,
  };
}
