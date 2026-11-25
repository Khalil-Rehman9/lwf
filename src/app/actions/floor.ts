"use server";
import { callMe } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { endCall, scheduleCallback, setDialerPaused, skipQueuedLead } from "@/lib/floor-ops";
import { dialFailText } from "@/components/format";
import { bool, run, str, variantOf, type ActionResult } from "./_util";

export async function callMeAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const r = await callMe(s, str(fd, "name"), str(fd, "number"), variantOf(fd));
    if (!r.ok) throw new InputError(dialFailText(r.skipReason));
    return { message: r.existing ? "A call to this number was just placed." : "Calling you now. Pick up." };
  });
}
export async function endCallAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { const r = await endCall(s, str(fd, "callId")); return { message: r.already ? "That call already ended." : "Hanging up. The call ends in a few seconds." }; });
}
export async function dialerPauseAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { const paused = bool(fd, "paused"); await setDialerPaused(s, paused); return { message: paused ? "Dialer paused. Live calls finish; no new campaign calls." : "Dialer running." }; });
}
export async function scheduleCallbackAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { await scheduleCallback(s, str(fd, "leadId"), new Date(str(fd, "at"))); return { message: "Callback scheduled." }; });
}
export async function skipQueuedAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { await skipQueuedLead(s, str(fd, "campaignId"), str(fd, "leadId")); return { message: "Skipped. Reconnect will not call this homeowner in this campaign." }; });
}
