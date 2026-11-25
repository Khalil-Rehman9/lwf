import { afterEach, describe, expect, it, vi } from "vitest";
import { RealEleven } from "@/lib/elevenlabs";

afterEach(() => vi.unstubAllGlobals());
const spec = { name: "Reconnect A", variant: "A" as const, prompt: "p", firstMessage: "f", tools: [], webhookUrl: "https://x.test/hook", postCallWebhookId: "wh", dataCollection: {}, existingAgentId: "agent_1" };

/** Fake ElevenLabs: the first PATCH (with tools) drops built_in_tools, the second (built_in_tools alone) keeps it. */
function fakeApi(keepEndCall: boolean) {
  const calls: { method: string; body: Record<string, unknown> | null }[] = [];
  let stored = false;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET"; const body = init?.body ? JSON.parse(init.body) : null; calls.push({ method, body });
    if (method === "PATCH" && keepEndCall && body && Object.keys(body.conversation_config.agent.prompt).join() === "built_in_tools") stored = true;
    return new Response(JSON.stringify({ conversation_config: { agent: { prompt: { built_in_tools: { end_call: stored ? { type: "system", name: "end_call" } : null } } } } }), { status: 200 });
  }));
  return calls;
}

describe("agent sync keeps the hang-up tool", () => {
  it("sends built_in_tools in its own request after the main update and reads it back", async () => {
    const calls = fakeApi(true);
    expect(await new RealEleven("k").upsertAgent(spec)).toEqual({ agentId: "agent_1" });
    const patches = calls.filter((c) => c.method === "PATCH");
    expect(patches, "main update, then built_in_tools alone").toHaveLength(2);
    expect(Object.keys(patches[1].body!.conversation_config as never as object)).toEqual(["agent"]);
    expect(JSON.stringify(patches[1].body)).toContain('"system_tool_type":"end_call"');
    expect(calls.at(-1)!.method, "the agent is read back to confirm end_call").toBe("GET");
  });
  it("fails loudly when ElevenLabs does not keep end_call", async () => {
    fakeApi(false);
    await expect(new RealEleven("k").upsertAgent(spec), "an agent that cannot hang up must not be reported as synced").rejects.toThrow(/end_call/);
  });
});
