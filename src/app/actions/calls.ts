"use server";
import { guard } from "@/lib/actions-core";
import { reingestCall, refetchRecording } from "@/lib/calls";
import { InputError } from "@/lib/dispatcher";
import { run, str, type ActionResult } from "./_util";

export async function reingestAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    guard(s, "calls_manage");
    const r = await reingestCall(str(fd, "id"));
    if (!r.ok) throw new InputError(`Could not re-ingest (${r.reason ?? "unknown"}).`);
    return { message: "Re-ingested from ElevenLabs." };
  });
}
export async function refetchRecordingAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    guard(s, "calls_manage");
    const r = await refetchRecording(str(fd, "id"));
    if (!r.ok) throw new InputError("No recording available for this call.");
    return { message: "Recording linked." };
  });
}
