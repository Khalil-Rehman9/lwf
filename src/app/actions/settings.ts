"use server";
import { setKillSwitch, setMode, setSmsEnabled, setTenDlcApproved, updateDialerSettings, setTestNumbers, startSeed } from "@/lib/actions-core";
import { runChecksNow } from "@/lib/credits";
import { InputError } from "@/lib/dispatcher";
import { dialFailText } from "@/components/format";
import { run, str, bool, numOrUndef, variantOf, type ActionResult } from "./_util";

export async function killSwitchAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { const on = bool(fd, "on"); const r = await setKillSwitch(s, on); return { message: on ? "Kill switch is ON. Nothing will dial." : r.changed ? "Kill switch is OFF." : "Already off." }; });
}
export async function modeAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { const mode = bool(fd, "on") ? "live" : "test"; await setMode(s, mode, str(fd, "confirm")); return { message: `Mode set to ${mode}.` }; });
}
export async function smsAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { const on = bool(fd, "on"); await setSmsEnabled(s, on); return { message: on ? "SMS sending enabled." : "SMS sending disabled." }; });
}
export async function tenDlcAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { const on = bool(fd, "on"); await setTenDlcApproved(s, on); return { message: on ? "10DLC marked approved." : "10DLC marked not approved (SMS turned off)." }; });
}
export async function dialerAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const patch: Record<string, unknown> = {};
    for (const k of ["maxConcurrent", "minutesCapMonth", "windowStartHour", "windowEndHour", "cooldownHours", "staleQueuedMin", "staleInProgressMin"]) { const v = numOrUndef(fd, k); if (v !== undefined) patch[k] = v; }
    for (const k of ["infoLink", "bookingLink"]) if (fd.has(k)) patch[k] = str(fd, k);
    if (str(fd, "callbackNumber")) patch.callbackNumber = str(fd, "callbackNumber"); // blank keeps the stored (masked) value
    const r = await updateDialerSettings(s, patch);
    return { message: r.changed.length ? `Saved: ${r.changed.join(", ")}` : "No changes." };
  });
}
export async function testNumbersAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const nums = str(fd, "numbers").split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
    const r = await setTestNumbers(s, nums);
    return { message: `${r.count} team test number(s) saved.` };
  });
}
export async function seedAction(fd: FormData): Promise<ActionResult<{ callId?: string }>> {
  return run(async (s) => {
    const persona = str(fd, "persona");
    if (!["warm", "busy", "hostile", "voicemail"].includes(persona)) throw new InputError("unknown persona");
    const r = await startSeed(s, persona as "warm", variantOf(fd));
    if (!r.ok) throw new InputError(dialFailText(r.skipReason));
    return { message: "Seed conversation started.", data: { callId: r.callId } };
  });
}

/** Health "Run checks now": refreshes the cached ElevenLabs credits before the page re-reads. */
export async function runChecksAction(): Promise<ActionResult> {
  return run(async (s) => { await runChecksNow(s); return { message: "Checked." }; });
}
