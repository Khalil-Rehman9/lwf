"use server";
import { addDncManual, removeDnc } from "@/lib/actions-core";
import { run, str, type ActionResult } from "./_util";

export async function addDncAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { await addDncManual(s, str(fd, "phone")); return { message: "Added to Do not call." }; });
}
export async function removeDncAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const r = await removeDnc(s, str(fd, "id"), str(fd, "reason"));
    return { message: r.removed ? "Removed. The lead stays suppressed until flags are cleared." : "Entry not found." };
  });
}
