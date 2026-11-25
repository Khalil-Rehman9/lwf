import { firstNamesFrom } from "@/lib/names";
import { confirmationText } from "@/lib/time";

export const LO_NAME = "Tal Topel";
export const COMPANY = "Light Work Finance";
export type DynamicVars = Record<string, string | boolean>;
/** Every variable the prompts reference. Always sent, empty string when unknown (except homeowner_first_name, which is "there" so the greeting never reads "Hi , this is Reconnect"). AVM, equity, lender and rates are deliberately NOT included. */
export const VARIABLE_NAMES = ["homeowner_first_name", "homeowner_full_name", "city", "lo_name", "company", "variant", "offered_slots", "callback_number", "is_test"] as const;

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
export function buildDynamicVariables(i: { ownerNames: string; firstNames?: string[]; city: string; variant: "A" | "B"; slots: Date[]; callbackNumber: string; isTest: boolean }): DynamicVars {
  const firstNames = i.firstNames ?? firstNamesFrom(i.ownerNames);
  return {
    homeowner_first_name: firstNames[0]?.trim() || "there", homeowner_full_name: fullNameFrom(i.ownerNames), city: i.city ?? "", lo_name: LO_NAME, company: COMPANY,
    variant: i.variant, offered_slots: offeredSlotsText(i.slots), callback_number: i.callbackNumber ?? "", is_test: i.isTest,
  };
}
