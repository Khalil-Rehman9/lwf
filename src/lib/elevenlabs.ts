/* eslint-disable @typescript-eslint/no-explicit-any -- untyped third-party JSON payloads are narrowed field by field */
import { sha256 } from "./util";
import { env } from "./env";

/**
 * Thin typed ElevenLabs Conversational AI client. MOCK_PROVIDERS=true returns a deterministic in-memory fake.
 * Endpoint shapes verified against the current docs (2026-11):
 *  - create/update agent (platform_settings.data_collection, workspace_overrides.webhooks): https://elevenlabs.io/docs/api-reference/agents/create
 *  - outbound call via Twilio (agent_id, agent_phone_number_id, to_number, conversation_initiation_client_data): https://elevenlabs.io/docs/api-reference/twilio/outbound-call
 *  - post-call webhooks (types, ElevenLabs-Signature, payload): https://elevenlabs.io/docs/agents-platform/workflows/post-call-webhooks
 *  - workspace webhooks (POST/GET /v1/workspace/webhooks, auth_type "hmac", secret returned once): https://elevenlabs.io/docs/api-reference/webhooks/create
 */
export type Turn = { role: "agent" | "user"; message: string; timeInCallSecs?: number };
export type DialRequest = { agentId: string; phoneNumberId: string; toNumber: string; dynamicVariables: Record<string, string | number | boolean>; idempotencyKey: string };
export type DialResult = { conversationId: string | null; callSid: string | null };
export type ConversationData = {
  conversationId: string; status: "in_progress" | "processing" | "done" | "failed"; transcript: Turn[];
  analysis: Record<string, unknown>; durationSec: number | null; startedAtUnix: number | null; hasAudio: boolean; terminationReason?: string | null;
};
export type DataCollectionItem = { type: "string" | "boolean" | "integer" | "number"; description: string };
export type AgentSpec = {
  name: string; variant: "A" | "B"; prompt: string; firstMessage: string; tools: ToolSpec[]; webhookUrl: string; existingAgentId?: string | null;
  /** Workspace post-call webhook to attach to the agent. null = leave the workspace default alone (never send null: that would switch the webhook off). */
  postCallWebhookId?: string | null; dataCollection?: Record<string, DataCollectionItem>;
};
export type WebhookSetup = { webhookId: string | null; created: boolean; manualStep: string | null };
export type ToolSpec = { name: string; description: string; url: string; secretHeader: string; secret: string; properties: Record<string, { type: string; description: string }>; required: string[] };
export type Persona = "warm" | "busy" | "hostile" | "voicemail";

export interface ElevenClient {
  outboundCall(r: DialRequest): Promise<DialResult>;
  getConversation(id: string): Promise<ConversationData | null>;
  getAudio(id: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  simulateConversation(agentId: string, persona: Persona, vars: Record<string, string | number | boolean>): Promise<ConversationData>;
  upsertAgent(spec: AgentSpec): Promise<{ agentId: string }>;
  /** Find or create the workspace post-call webhook for `url`. Never throws: when the API refuses, returns a manual step for the dashboard. */
  ensurePostCallWebhook(url: string): Promise<WebhookSetup>;
}

const BASE = "https://api.elevenlabs.io";
export class RealEleven implements ElevenClient {
  constructor(private key: string) {}
  private async req(method: string, path: string, body?: unknown, raw = false): Promise<Response> {
    const res = await fetch(BASE + path, { method, headers: { "xi-api-key": this.key, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    if (!res.ok && !(raw && res.status === 404)) throw new Error(`elevenlabs ${method} ${path.split("?")[0].replace(/[A-Za-z0-9_-]{20,}/g, ":id")} -> ${res.status}`);
    return res;
  }
  async outboundCall(r: DialRequest): Promise<DialResult> {
    const res = await this.req("POST", "/v1/convai/twilio/outbound-call", {
      agent_id: r.agentId, agent_phone_number_id: r.phoneNumberId, to_number: r.toNumber,
      conversation_initiation_client_data: { dynamic_variables: r.dynamicVariables },
    });
    const j = (await res.json()) as { success?: boolean; conversation_id?: string | null; callSid?: string | null };
    if (j.success === false) throw new Error("elevenlabs outbound-call rejected");
    return { conversationId: j.conversation_id ?? null, callSid: j.callSid ?? null };
  }
  async getConversation(id: string): Promise<ConversationData | null> {
    const res = await this.req("GET", `/v1/convai/conversations/${encodeURIComponent(id)}`, undefined, true);
    if (res.status === 404) return null;
    return normalizeConversation(await res.json());
  }
  async getAudio(id: string) {
    const res = await this.req("GET", `/v1/convai/conversations/${encodeURIComponent(id)}/audio`, undefined, true);
    if (res.status === 404) return null;
    return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "audio/mpeg" };
  }
  async simulateConversation(agentId: string, persona: Persona, vars: Record<string, string | number | boolean>) {
    const res = await this.req("POST", `/v1/convai/agents/${encodeURIComponent(agentId)}/simulate-conversation`, {
      simulation_specification: { simulated_user_config: { prompt: { prompt: PERSONA_PROMPTS[persona] } }, dynamic_variables: vars },
    });
    const j = (await res.json()) as { simulated_conversation?: unknown[]; analysis?: Record<string, unknown> };
    return normalizeConversation({ conversation_id: `sim_${sha256(agentId + persona + Date.now()).slice(0, 12)}`, status: "done", transcript: j.simulated_conversation ?? [], analysis: j.analysis ?? {}, metadata: {} });
  }
  async upsertAgent(s: AgentSpec) {
    const body = buildAgentPayload(s);
    if (s.existingAgentId) { await this.req("PATCH", `/v1/convai/agents/${s.existingAgentId}`, body); return { agentId: s.existingAgentId }; }
    const res = await this.req("POST", "/v1/convai/agents/create", body);
    return { agentId: ((await res.json()) as { agent_id: string }).agent_id };
  }
  async ensurePostCallWebhook(url: string): Promise<WebhookSetup> {
    const dashboard = `In the ElevenLabs dashboard (Agents > Settings > Post-call webhook) create an HMAC webhook for ${url}, select it as the workspace post-call webhook, and copy its signing secret into ELEVENLABS_WEBHOOK_SECRET.`;
    const secretHint = env("ELEVENLABS_WEBHOOK_SECRET") ? null : `ELEVENLABS_WEBHOOK_SECRET is not set: copy the signing secret of this webhook from the ElevenLabs dashboard into it, otherwise every webhook is rejected with 401.`;
    if (!/^https:\/\//.test(url)) return { webhookId: null, created: false, manualStep: `APP_BASE_URL must be a public https URL. ${dashboard}` };
    try {
      const list = (await (await this.req("GET", "/v1/workspace/webhooks")).json()) as { webhooks?: { webhook_id: string; webhook_url: string; is_disabled?: boolean; auth_type?: string }[] };
      const found = (list.webhooks ?? []).find((w) => w.webhook_url === url && !w.is_disabled);
      if (found) return { webhookId: found.webhook_id, created: false, manualStep: secretHint };
      const res = await this.req("POST", "/v1/workspace/webhooks", { settings: { auth_type: "hmac", name: "Alex post-call", webhook_url: url } });
      const j = (await res.json()) as { webhook_id?: string };
      if (!j.webhook_id) return { webhookId: null, created: false, manualStep: dashboard };
      // The signing secret is returned only once and is deliberately not logged or stored here.
      return { webhookId: j.webhook_id, created: true, manualStep: `Webhook created. ${secretHint ?? "Check that ELEVENLABS_WEBHOOK_SECRET equals the new webhook's signing secret (ElevenLabs dashboard > Webhooks)."}` };
    } catch (e) {
      return { webhookId: null, created: false, manualStep: `Could not manage the webhook through the API (${(e as Error).message.slice(0, 80)}). ${dashboard}` };
    }
  }
}

/** Body for agent create (POST) and update (PATCH). Exported for tests. */
export function buildAgentPayload(s: AgentSpec) {
  const tools = s.tools.map((t) => ({
    type: "webhook", name: t.name, description: t.description,
    api_schema: { url: t.url, method: "POST", request_headers: { [t.secretHeader]: t.secret }, request_body_schema: { type: "object", properties: { conversation_id: { type: "string", dynamic_variable: "system__conversation_id" }, ...t.properties }, required: ["conversation_id", ...t.required] } },
  }));
  const conversation_config = { agent: { first_message: s.firstMessage, prompt: { prompt: s.prompt, tools } } };
  const platform_settings: Record<string, unknown> = {};
  if (s.dataCollection && Object.keys(s.dataCollection).length) platform_settings.data_collection = s.dataCollection;
  if (s.postCallWebhookId) platform_settings.workspace_overrides = { webhooks: { post_call_webhook_id: s.postCallWebhookId, events: ["transcript", "call_initiation_failure"], transcript_format: "json" } };
  return { name: s.name, conversation_config, platform_settings };
}

const PERSONA_PROMPTS: Record<Persona, string> = {
  warm: "You are a friendly homeowner. You have a moment, you are curious, and you agree to a 10 minute call with Tal on Thursday.",
  busy: "You are a busy homeowner. You say it is a bad time and ask to be called back after 5 PM.",
  hostile: "You are annoyed by sales calls and tell the caller to take you off the list.",
  voicemail: "You are a voicemail greeting: 'You have reached the Smiths, please leave a message after the tone.'",
};

export function normalizeConversation(raw: unknown): ConversationData {
  const r = (raw ?? {}) as Record<string, any>;
  const tr = Array.isArray(r.transcript) ? r.transcript : [];
  const meta = r.metadata ?? {};
  const status = r.status === "done" ? "done" : r.status === "failed" ? "failed" : r.status === "processing" ? "processing" : "in_progress";
  return {
    conversationId: String(r.conversation_id ?? r.conversationId ?? ""), status,
    transcript: tr.filter((t: any) => t && (t.role === "agent" || t.role === "user") && typeof t.message === "string" && t.message.length > 0)
      .map((t: any) => ({ role: t.role, message: t.message, timeInCallSecs: typeof t.time_in_call_secs === "number" ? t.time_in_call_secs : undefined })),
    analysis: (r.analysis ?? {}) as Record<string, unknown>,
    durationSec: typeof meta.call_duration_secs === "number" ? meta.call_duration_secs : null,
    startedAtUnix: typeof meta.start_time_unix_secs === "number" ? meta.start_time_unix_secs : null,
    hasAudio: r.has_audio === true || r.hasAudio === true || meta.has_audio === true,
    terminationReason: typeof meta.termination_reason === "string" ? meta.termination_reason : null,
  };
}

/** Deterministic in-memory fake. Tests drive it via mockEleven. */
export class MockEleven implements ElevenClient {
  dials: DialRequest[] = []; conversations = new Map<string, ConversationData>(); failNextDial = false; agents = new Map<string, AgentSpec>();
  reset() { this.dials = []; this.conversations.clear(); this.failNextDial = false; this.agents.clear(); this.webhookSetups = []; }
  async outboundCall(r: DialRequest): Promise<DialResult> {
    if (this.failNextDial) { this.failNextDial = false; throw new Error("mock dial failure"); }
    this.dials.push(r);
    const h = sha256(r.idempotencyKey).slice(0, 16);
    return { conversationId: `conv_mock_${h}`, callSid: `CAmock${h}` };
  }
  async getConversation(id: string) { return this.conversations.get(id) ?? null; }
  async getAudio(id: string) { return this.conversations.get(id)?.hasAudio ? { bytes: new Uint8Array([82, 73, 70, 70]), contentType: "audio/mpeg" } : null; }
  async simulateConversation(_agentId: string, persona: Persona, vars: Record<string, string | number | boolean>): Promise<ConversationData> {
    const name = String(vars.homeowner_first_name ?? "") || "there";
    const script: Record<Persona, [Turn[], string]> = {
      warm: [[{ role: "agent", message: `Hi ${name}, this is Alex, an AI assistant for Tal at Light Work Finance. Is now an okay time?` }, { role: "user", message: "Sure, go ahead." }, { role: "agent", message: "Great, would Thursday work for a 10 minute call with Tal?" }, { role: "user", message: "Thursday works." }], "booked"],
      busy: [[{ role: "agent", message: `Hi ${name}, this is Alex, an AI assistant for Tal at Light Work Finance. Is now an okay time?` }, { role: "user", message: "I'm busy, call me after 5." }], "callback"],
      hostile: [[{ role: "agent", message: `Hi ${name}, this is Alex, an AI assistant for Tal at Light Work Finance. Is now an okay time?` }, { role: "user", message: "Take me off your list." }], "removed"],
      voicemail: [[{ role: "agent", message: "Hi, this is Alex, an AI assistant calling for Tal at Light Work Finance. Please call us back." }], "voicemail"],
    };
    const [transcript, outcome] = script[persona];
    return { conversationId: `sim_mock_${persona}`, status: "done", transcript, analysis: { transcript_summary: `Simulated ${persona} persona`, data_collection_results: { outcome: { value: outcome } } }, durationSec: 30, startedAtUnix: null, hasAudio: false };
  }
  webhookSetups: string[] = [];
  async upsertAgent(s: AgentSpec) { const agentId = s.existingAgentId ?? `agent_mock_${s.variant}`; this.agents.set(agentId, s); return { agentId }; }
  async ensurePostCallWebhook(url: string): Promise<WebhookSetup> { this.webhookSetups.push(url); return { webhookId: "wh_mock", created: false, manualStep: null }; }
}
export const mockEleven = ((globalThis as any).__mockEleven ??= new MockEleven()) as MockEleven;

export function getEleven(): ElevenClient {
  if (process.env.MOCK_PROVIDERS === "true") return mockEleven;
  const key = env("ELEVENLABS_API_KEY");
  if (!key) throw new Error("ELEVENLABS_API_KEY missing"); // fail closed
  return new RealEleven(key);
}
