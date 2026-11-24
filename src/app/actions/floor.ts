"use server";
import { callMe } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { dialFailText } from "@/components/format";
import { run, str, variantOf, type ActionResult } from "./_util";

export async function callMeAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const r = await callMe(s, str(fd, "name"), str(fd, "number"), variantOf(fd));
    if (!r.ok) throw new InputError(dialFailText(r.skipReason));
    return { message: r.existing ? "A call to this number was just placed." : "Calling you now. Pick up." };
  });
}
