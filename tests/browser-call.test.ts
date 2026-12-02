import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { startBrowserCall, releaseBrowserCall, setKillSwitch } from "@/lib/actions-core";
import { BROWSER_PHONE } from "@/lib/dispatcher";
import { handleElevenLabs } from "@/lib/webhooks";
import { runTool } from "@/lib/agent-tools";
import { mockEleven } from "@/lib/elevenlabs";
import { ForbiddenError } from "@/lib/rbac";
import { activeLines } from "@/lib/calls";
import { getSettings } from "@/lib/settings";
import { elevenReq, NOW, resetDb, resetMocks, seedBasics, sess } from "./helpers";

const admin = sess("admin"), op = sess("operator"), viewer = sess("viewer");
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });
const callById = async (id: string) => (await db.select().from(schema.call).where(eq(schema.call.id, id)))[0];

describe("browser test call (talk to the agent from the New call drawer)", () => {
  it("mints a WebRTC session and a seeded call row that already carries the conversation id", async () => {
    const r = await startBrowserCall(op, "Khalil", "B", NOW);
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.token).toMatch(/^tok_mock_/); expect(r.conversationId).toMatch(/^conv_mock_browser_/); expect(r.variant).toBe("B");
    const c = await callById(r.callId);
    expect(c).toMatchObject({ source: "seed", isSeeded: true, status: "in_progress", dialedNumber: BROWSER_PHONE, elevenConversationId: r.conversationId, variant: "B" });
    expect(r.variables).toMatchObject({ homeowner_first_name: "Khalil", variant: "B", is_test: true, dialed_last4: "0 0 0 5" });
    expect(mockEleven.dials, "no phone line is used").toHaveLength(0);
    expect(await activeLines(NOW, await getSettings()), "a browser call never occupies a line").toBe(0);
  });

  it("viewers cannot start one; the kill switch blocks it like every other call", async () => {
    await expect(startBrowserCall(viewer, "V", "A", NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await setKillSwitch(admin, true);
    expect(await startBrowserCall(op, "K", "A", NOW)).toEqual({ ok: false, skipReason: "kill_switch" });
  });

  it("the agent tools and the post-call webhook find the call by its conversation id", async () => {
    const r = await startBrowserCall(op, "Khalil", "A", NOW); if (!r.ok) throw new Error("not started");
    const t = await runTool("capture_mobile_number", { conversation_id: r.conversationId, number: "called" }, NOW);
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    const w = elevenReq("post_call_transcription", {
      conversation_id: r.conversationId, status: "done",
      transcript: [{ role: "agent", message: "Hi Khalil, this is Jessica, I'm calling for Tal at Light Work Finance. Full disclosure, I'm an AI assistant and this call may be recorded." }, { role: "user", message: "Take me off your list." }],
      analysis: { data_collection_results: { outcome: { value: "removed" } } }, metadata: { call_duration_secs: 40, has_audio: true },
    }, NOW);
    const res = await handleElevenLabs(w.raw, w.sig, NOW); expect(res.status).toBeLessThan(300);
    const c = await callById(r.callId);
    expect(c.status).toBe("ended"); expect(c.outcome).toBe("removed"); expect(c.transcript).toHaveLength(2); expect(c.qaChecks).toBeTruthy();
  });

  it("a browser call left open is ended when the next one starts; End marks the call ended once", async () => {
    const a = await startBrowserCall(op, "K", "A", NOW); if (!a.ok) throw new Error("not started");
    const b = await startBrowserCall(op, "K", "A", new Date(NOW.getTime() + 5_000)); if (!b.ok) throw new Error("second not started");
    expect((await callById(a.callId)).status).toBe("ended"); expect((await callById(a.callId)).endedBy).toBe("browser_replaced");
    expect(await releaseBrowserCall(op, b.callId, new Date(NOW.getTime() + 60_000))).toEqual({ ended: true });
    expect(await releaseBrowserCall(op, b.callId)).toEqual({ ended: false });
    expect((await callById(b.callId)).status).toBe("ended");
  });
});
