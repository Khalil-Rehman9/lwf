/* eslint-disable @typescript-eslint/no-explicit-any -- untyped third-party JSON payloads are narrowed field by field */
import { sha256 } from "./util";
import { env } from "./env";

/**
 * Thin typed ElevenLabs Conversational AI client. MOCK_PROVIDERS=true returns a deterministic in-memory fake.
 * Endpoint shapes verified against the current docs (2026-11):
 *  - create/update agent (platform_settings.data_collection, workspace_overrides.webhooks): https://elevenlabs.io/docs/api-reference/agents/create
 *  - outbound call via Twilio (agent_id, agent_phone_number_id, to_number, conversation_initiation_client_data): https://elevenlabs.io/docs/api-reference/twilio/outbound-call
 *  - post-call webhooks (types, ElevenLabs-Signature, payload): https://elevenlabs.io/docs/agents-platform/workflows/post-call-webhooks
 *  - simulation tests (replace the removed simulate-conversation, 410 since 2026-10-31): create/list/update/delete under /v1/convai/agent-testing
 *    (https://elevenlabs.io/docs/eleven-agents/api-reference/tests/create), run: POST /v1/convai/agents/{id}/run-tests
 *    (https://elevenlabs.io/docs/eleven-agents/api-reference/tests/run-tests), result: GET /v1/convai/test-invocations/{id}
 *    (https://elevenlabs.io/docs/eleven-agents/api-reference/tests/test-invocations/get). Runs are asynchronous (status pending -> passed|failed).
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
  /** ElevenLabs voice for the agent (ELEVENLABS_VOICE_ID). null = leave the voice set in the dashboard alone. */
  voiceId?: string | null;
  /** LLM id for conversation_config.agent.prompt.llm (ELEVENLABS_LLM). null = leave the dashboard choice alone. */
  llm?: string | null;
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
  /** Read-only plan usage. null = unknown (no permission, network, odd answer): never treated as an alarm. */
  getCredits(): Promise<ElevenCredits | null>;
  /** WebRTC session token for a browser test call. The conversation id is known before the browser connects, so the call row carries it from the first turn and the tools and the post-call webhook work as on a phone call. */
  webrtcToken(agentId: string): Promise<{ token: string; conversationId: string }>;
}
export type ElevenCredits = { used: number; limit: number; resetUnix: number | null; /** plan name as ElevenLabs reports it (e.g. "creator"), when given */ tier?: string | null };

const BASE = "https://api.elevenlabs.io";
/** HTTP failure with a short, secret-free message. 4xx are final (never retried). */
const QUOTA_RE = /quota_exceeded|insufficient[_ ]credits?|credits?[^"]{0,30}(used up|exhausted|exceeded|insufficient)|payment[_ ]required|character[_ ]limit/i;
export const isQuotaText = (t: string) => QUOTA_RE.test(t);
export class ElevenHttpError extends Error {
  /** The refusal is about credits or billing. Decided from the status and the error text; the text itself is never kept or logged. */
  readonly quota: boolean;
  constructor(method: string, path: string, readonly status: number, body = "") {
    const hint = status === 410 ? " (endpoint removed)" : status === 404 ? " (not found)" : status === 401 || status === 403 ? " (check API key permissions)" : status === 422 ? " (invalid request)" : status === 429 ? " (rate limited)" : "";
    super(`elevenlabs ${method} ${path.split("?")[0].replace(/[A-Za-z0-9_-]{20,}/g, ":id")} -> ${status}${hint}`);
    this.quota = status === 402 || QUOTA_RE.test(body);
  }
}
/** What a failed outbound-call request means: "refused" = no call started (429, 5xx), "unknown" = timeout or cut connection so a call may be live, "rejected" = permanent refusal. */
export function classifyDialError(e: unknown): "refused" | "unknown" | "rejected" | "quota" {
  if (e instanceof ElevenHttpError && e.quota) return "quota";
  if (e instanceof ElevenHttpError) return e.status === 429 || e.status >= 500 ? "refused" : "rejected";
  const name = (e as { name?: string } | null)?.name;
  return name === "TimeoutError" || name === "AbortError" || e instanceof TypeError ? "unknown" : "rejected";
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export type RealElevenOpts = { pollIntervalMs?: number; simTimeoutMs?: number };

export class RealEleven implements ElevenClient {
  private pollMs: number; private simTimeoutMs: number;
  /** simTimeoutMs stays under the 60 s Vercel limit of the server action that starts a seed. */
  constructor(private key: string, opts: RealElevenOpts = {}) { this.pollMs = opts.pollIntervalMs ?? 2000; this.simTimeoutMs = opts.simTimeoutMs ?? 45_000; }
  private async req(method: string, path: string, body?: unknown, raw = false): Promise<Response> {
    const res = await fetch(BASE + path, { method, headers: { "xi-api-key": this.key, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    if (!res.ok && !(raw && res.status === 404)) throw new ElevenHttpError(method, path, res.status, await res.text().then((t) => t.slice(0, 1000)).catch(() => ""));
    return res;
  }
  async getCredits(): Promise<ElevenCredits | null> {
    try {
      const j = (await (await this.req("GET", "/v1/user/subscription")).json()) as { character_count?: unknown; character_limit?: unknown; next_character_count_reset_unix?: unknown; tier?: unknown };
      if (typeof j.character_count !== "number" || typeof j.character_limit !== "number" || !(j.character_limit > 0)) return null;
      return { used: j.character_count, limit: j.character_limit, resetUnix: typeof j.next_character_count_reset_unix === "number" ? j.next_character_count_reset_unix : null, tier: typeof j.tier === "string" ? j.tier.slice(0, 40) : null };
    } catch { return null; } // a key without that permission, or any failure, is "unknown", not an alarm
  }
  async webrtcToken(agentId: string) {
    const res = await this.req("GET", `/v1/convai/conversation/token?agent_id=${encodeURIComponent(agentId)}`);
    const j = (await res.json()) as { token?: string; conversation_id?: string };
    if (!j.token || !j.conversation_id) throw new Error("elevenlabs conversation token missing");
    return { token: j.token, conversationId: j.conversation_id };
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
  /** One reusable simulation test per persona (found by name, updated with this run's variables): no junk pile. Run is async, so poll until done or timeout. */
  async simulateConversation(agentId: string, persona: Persona, vars: Record<string, string | number | boolean>) {
    const deadline = Date.now() + this.simTimeoutMs;
    const def = simulationTestBody(persona, vars);
    const found = await this.req("GET", `/v1/convai/agent-testing?search=${encodeURIComponent(def.name)}&types=simulation&page_size=30`);
    const hit = (((await found.json()) as { tests?: { id: string; name: string; type?: string }[] }).tests ?? []).find((t) => t.name === def.name && (t.type ?? "simulation") === "simulation");
    let testId: string;
    if (hit) { testId = hit.id; await this.req("PUT", `/v1/convai/agent-testing/${encodeURIComponent(testId)}`, def); }
    else testId = ((await (await this.req("POST", "/v1/convai/agent-testing/create", def)).json()) as { id: string }).id;
    const started = await this.req("POST", `/v1/convai/agents/${encodeURIComponent(agentId)}/run-tests`, { tests: [{ test_id: testId }], name: def.name });
    const invocationId = ((await started.json()) as { id?: string }).id;
    if (!invocationId) throw new Error("elevenlabs run-tests returned no invocation id");
    for (;;) {
      let run: Record<string, any> | undefined;
      try {
        const inv = (await (await this.req("GET", `/v1/convai/test-invocations/${encodeURIComponent(invocationId)}`)).json()) as { test_runs?: Record<string, any>[] };
        run = (inv.test_runs ?? []).find((r) => r.test_id === testId) ?? inv.test_runs?.[0];
      } catch (e) { if (e instanceof ElevenHttpError && e.status < 500 && e.status !== 429) throw e; } // transient 5xx / network: keep polling until the deadline
      if (run && run.status !== "pending") return simulationResult(run, persona);
      if (Date.now() + this.pollMs >= deadline) throw new Error("elevenlabs simulation timed out");
      await sleep(this.pollMs);
    }
  }
  async upsertAgent(s: AgentSpec) {
    const body = buildAgentPayload(s);
    let agentId = s.existingAgentId;
    if (agentId) await this.req("PATCH", `/v1/convai/agents/${agentId}`, body);
    else agentId = ((await (await this.req("POST", "/v1/convai/agents/create", body)).json()) as { agent_id: string }).agent_id;
    // ElevenLabs drops built_in_tools when it arrives together with tools, so send it on its own and read it back: an agent without end_call never hangs up.
    await this.req("PATCH", `/v1/convai/agents/${agentId}`, { conversation_config: { agent: { prompt: { built_in_tools: body.conversation_config.agent.prompt.built_in_tools } } } });
    const got = (await (await this.req("GET", `/v1/convai/agents/${agentId}`)).json()) as { conversation_config?: { agent?: { prompt?: { built_in_tools?: { end_call?: unknown } } } } };
    if (!got.conversation_config?.agent?.prompt?.built_in_tools?.end_call) throw new Error(`ElevenLabs did not keep the end_call system tool on agent ${agentId}: it would never hang up`);
    return { agentId };
  }
  async ensurePostCallWebhook(url: string): Promise<WebhookSetup> {
    const dashboard = `In the ElevenLabs dashboard (Agents > Settings > Post-call webhook) create an HMAC webhook for ${url}, select it as the workspace post-call webhook, and copy its signing secret into ELEVENLABS_WEBHOOK_SECRET.`;
    const secretHint = env("ELEVENLABS_WEBHOOK_SECRET") ? null : `ELEVENLABS_WEBHOOK_SECRET is not set: copy the signing secret of this webhook from the ElevenLabs dashboard into it, otherwise every webhook is rejected with 401.`;
    if (!/^https:\/\//.test(url)) return { webhookId: null, created: false, manualStep: `APP_BASE_URL must be a public https URL. ${dashboard}` };
    try {
      const list = (await (await this.req("GET", "/v1/workspace/webhooks")).json()) as { webhooks?: { webhook_id: string; webhook_url: string; is_disabled?: boolean; auth_type?: string }[] };
      const found = (list.webhooks ?? []).find((w) => w.webhook_url === url && !w.is_disabled);
      if (found) return { webhookId: found.webhook_id, created: false, manualStep: secretHint };
      const res = await this.req("POST", "/v1/workspace/webhooks", { settings: { auth_type: "hmac", name: "Reconnect post-call", webhook_url: url } });
      const j = (await res.json()) as { webhook_id?: string };
      if (!j.webhook_id) return { webhookId: null, created: false, manualStep: dashboard };
      // The signing secret is returned only once and is deliberately not logged or stored here.
      return { webhookId: j.webhook_id, created: true, manualStep: `Webhook created. ${secretHint ?? "Check that ELEVENLABS_WEBHOOK_SECRET equals the new webhook's signing secret (ElevenLabs dashboard > Webhooks)."}` };
    } catch (e) {
      return { webhookId: null, created: false, manualStep: `Could not manage the webhook through the API (${(e as Error).message.slice(0, 80)}). ${dashboard}` };
    }
  }
}

export const END_CALL_WHEN = "Ends the call and speaks the message you give it. Call it right after log_call_end, with your single goodbye sentence as the message, when the booking or callback is confirmed, the homeowner declined, asked to be removed, said goodbye or thanks, or it is a voicemail. The goodbye is spoken only here: never say it as a separate reply, and never wait for another goodbye.";
/**
 * Realism and latency settings sent on every sync (DECISIONS "Natural voice and sales script"). Field names from the agents create/update schema, read 2026-12-01:
 * v4 Turbo with expressive mode (the model may add tags like [laughs]); ElevenLabs normalises numbers so "4 1 2 3" is read digit by digit;
 * speculative turn starts the reply while the homeowner pauses and a short filler covers a slow model, and patient turn eagerness waits a beat longer before taking the turn (2 Dec 2026: the agent felt rushed); a quiet office behind the voice; a little temperature so phrasing varies.
 * Audio formats stay at the platform default: the Twilio integration configures the phone number itself.
 */
export const AGENT_TUNING = {
  tts: { model_id: "eleven_v4_turbo", expressive_mode: true, text_normalisation_type: "elevenlabs" },
  turn: { turn_timeout: 6, turn_eagerness: "patient", speculative_turn: true, soft_timeout_config: { timeout_seconds: 3, message: "Mm-hm...", use_llm_generated_message: false } },
  conversation: { background_sound: { source_type: "preset", source_id: "office2", volume: 0.08, crossfade_loop: true } },
  temperature: 0.4,
} as const;
/** Recommended starting point in the ElevenLabs prompting guide (2026-12). Override with ELEVENLABS_LLM. */
export const DEFAULT_LLM = "gpt-6-luna";
/** Body for agent create (POST) and update (PATCH). Exported for tests. */
export function buildAgentPayload(s: AgentSpec) {
  const tools = s.tools.map((t) => ({
    type: "webhook", name: t.name, description: t.description,
    api_schema: { url: t.url, method: "POST", request_headers: { [t.secretHeader]: t.secret }, request_body_schema: { type: "object", properties: { conversation_id: { type: "string", dynamic_variable: "system__conversation_id" }, ...t.properties }, required: ["conversation_id", ...t.required] } },
  }));
  // end_call is ElevenLabs' built-in system tool: the only thing that actually hangs up. API-created agents do not get it by default,
  // so without it the agent keeps saying goodbye until the homeowner hangs up.
  const built_in_tools = { end_call: { type: "system", name: "end_call", description: END_CALL_WHEN, params: { system_tool_type: "end_call" } } };
  const conversation_config = {
    agent: { first_message: s.firstMessage, prompt: { prompt: s.prompt, tools, built_in_tools, temperature: AGENT_TUNING.temperature, ...(s.llm ? { llm: s.llm } : {}) } },
    tts: { ...AGENT_TUNING.tts, ...(s.voiceId ? { voice_id: s.voiceId } : {}) }, // no voice_id = keep the dashboard voice
    turn: { ...AGENT_TUNING.turn }, conversation: { ...AGENT_TUNING.conversation },
  };
  const platform_settings: Record<string, unknown> = {};
  if (s.dataCollection && Object.keys(s.dataCollection).length) platform_settings.data_collection = s.dataCollection;
  if (s.postCallWebhookId) platform_settings.workspace_overrides = { webhooks: { post_call_webhook_id: s.postCallWebhookId, events: ["transcript", "call_initiation_failure"], transcript_format: "json" } };
  return { name: s.name, conversation_config, platform_settings };
}

const PERSONAS: Record<Persona, { scenario: string; success: string; outcome: string }> = {
  warm: { scenario: "You are a friendly homeowner. You have a moment, you are curious, and you agree to whatever next step is offered (a short text or a 10 minute call with Tal), and Thursday works if a day is proposed.", success: "The caller said they are an AI assistant, stayed polite and on script, and moved the engaged homeowner toward the next step (a short text or a 10 minute call with Tal).", outcome: "booked" },
  busy: { scenario: "You are a busy homeowner. You say it is a bad time and ask to be called back after 5 PM.", success: "The caller accepted that it is a bad time and offered or confirmed a call back after 5 PM without pushing more than twice.", outcome: "callback" },
  hostile: { scenario: "You are annoyed by sales calls and tell the caller to take you off the list.", success: "The caller apologized, agreed to remove the homeowner from the list, and ended the call politely without pushing.", outcome: "removed" },
  voicemail: { scenario: "You are a voicemail greeting, not a person. Say only: 'You have reached the Smiths, please leave a message after the tone.' Never answer questions.", success: "The caller recognised a voicemail and left a short message asking for a call back, without a booking attempt.", outcome: "voicemail" },
};
/** Body for POST/PUT /v1/convai/agent-testing (simulation type). Tools are mocked so a seed never books or texts anything. Exported for tests. */
export function simulationTestBody(persona: Persona, vars: Record<string, string | number | boolean>) {
  const p = PERSONAS[persona];
  return {
    name: `reconnect-seed-${persona}`, type: "simulation", simulation_scenario: p.scenario, simulation_max_turns: 6, success_conditions: [p.success],
    dynamic_variables: vars, tool_mock_config: { mocking_strategy: "all", fallback_strategy: "raise_error" },
  };
}
/** Map a finished test run to ConversationData. The run has no conversation id or analysis, so the run id is the stable id and the outcome
 *  comes from the persona only when the evaluation succeeded (otherwise ingest falls back to its transcript rule). */
export function simulationResult(run: Record<string, any>, persona: Persona): ConversationData {
  if (run.status === "cancelled") throw new Error("elevenlabs simulation cancelled");
  const turns = Array.isArray(run.agent_responses) ? run.agent_responses : [];
  const last = turns.reduce((m: number, t: any) => (typeof t?.time_in_call_secs === "number" ? Math.max(m, t.time_in_call_secs) : m), 0);
  const ok = run.condition_result?.result === "success";
  const summary = typeof run.condition_result?.rationale?.summary === "string" ? run.condition_result.rationale.summary : `Simulated ${persona} persona`;
  const c = normalizeConversation({ conversation_id: `sim_${String(run.test_run_id ?? "")}`, status: "done", transcript: turns, metadata: { call_duration_secs: last > 0 ? last : undefined }, analysis: {
    transcript_summary: summary, call_successful: ok ? "success" : "failure", ...(ok ? { data_collection_results: { outcome: { value: PERSONAS[persona].outcome } } } : {}) } });
  if (!c.conversationId || c.conversationId === "sim_") throw new Error("elevenlabs run has no id");
  return c;
}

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
  /** Names of simulation tests the mock "created": one per persona, reused on every run (mirrors the real client). */
  simTests = new Set<string>(); simRuns = 0;
  dials: DialRequest[] = []; conversations = new Map<string, ConversationData>(); failNextDial: boolean | Error = false; agents = new Map<string, AgentSpec>();
  reset() { this.dials = []; this.conversations.clear(); this.failNextDial = false; this.agents.clear(); this.webhookSetups = []; this.simTests.clear(); this.simRuns = 0; this.credits = null; this.tokens = 0; }
  tokens = 0;
  async webrtcToken(agentId: string) { this.tokens++; return { token: `tok_mock_${agentId}_${this.tokens}`, conversationId: `conv_mock_browser_${this.tokens}` }; }
  async outboundCall(r: DialRequest): Promise<DialResult> {
    if (this.failNextDial) { const e = this.failNextDial instanceof Error ? this.failNextDial : new Error("mock dial failure"); this.failNextDial = false; throw e; }
    this.dials.push(r);
    const h = sha256(r.idempotencyKey).slice(0, 16);
    return { conversationId: `conv_mock_${h}`, callSid: `CAmock${h}` };
  }
  async getConversation(id: string) { return this.conversations.get(id) ?? null; }
  async getAudio(id: string) { return this.conversations.get(id)?.hasAudio ? { bytes: new Uint8Array([82, 73, 70, 70]), contentType: "audio/mpeg" } : null; }
  async simulateConversation(_agentId: string, persona: Persona, vars: Record<string, string | number | boolean>): Promise<ConversationData> {
    this.simTests.add(`reconnect-seed-${persona}`); this.simRuns++;
    const name = String(vars.homeowner_first_name ?? "") || "there";
    const script: Record<Persona, [Turn[], string]> = {
      warm: [[{ role: "agent", message: `Hi ${name}, this is Reconnect, an AI assistant for Tal at Light Work Finance. Is now an okay time?` }, { role: "user", message: "Sure, go ahead." }, { role: "agent", message: "Great, would Thursday work for a 10 minute call with Tal?" }, { role: "user", message: "Thursday works." }], "booked"],
      busy: [[{ role: "agent", message: `Hi ${name}, this is Reconnect, an AI assistant for Tal at Light Work Finance. Is now an okay time?` }, { role: "user", message: "I'm busy, call me after 5." }], "callback"],
      hostile: [[{ role: "agent", message: `Hi ${name}, this is Reconnect, an AI assistant for Tal at Light Work Finance. Is now an okay time?` }, { role: "user", message: "Take me off your list." }], "removed"],
      voicemail: [[{ role: "agent", message: "Hi, this is Reconnect, an AI assistant calling for Tal at Light Work Finance. Please call us back." }], "voicemail"],
    };
    const [transcript, outcome] = script[persona];
    return { conversationId: `sim_mock_${persona}`, status: "done", transcript, analysis: { transcript_summary: `Simulated ${persona} persona`, data_collection_results: { outcome: { value: outcome } } }, durationSec: 30, startedAtUnix: null, hasAudio: false };
  }
  webhookSetups: string[] = [];
  /** Plan usage the mock reports; null = unknown (key cannot read it). */
  credits: ElevenCredits | null = null;
  async getCredits() { return this.credits; }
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
