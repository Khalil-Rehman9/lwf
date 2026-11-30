import { sql } from "drizzle-orm";
import { pgTable, text, integer, boolean, timestamp, jsonb, uniqueIndex, index, bigint, date, real, primaryKey } from "drizzle-orm/pg-core";

const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const ts = (n: string) => timestamp(n, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();

export const user = pgTable("user", {
  id: id(), username: text("username").notNull().unique(), passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: ["admin", "operator", "viewer"] }).notNull(), createdAt: createdAt(),
});

export const lead = pgTable("lead", {
  id: id(), sourceFile: text("source_file"), ownerNames: text("owner_names").notNull(), firstNames: text("first_names").array().notNull().default(sql`'{}'`),
  address: text("address").notNull(), city: text("city").notNull(), state: text("state").notNull().default("CA"), zip: text("zip").notNull(),
  propertyType: text("property_type"), yearBuilt: integer("year_built"),
  phoneE164: text("phone_e164").notNull(), phoneType: text("phone_type", { enum: ["cell", "landline", "unknown"] }).notNull().default("unknown"),
  altPhones: text("alt_phones").array().notNull().default(sql`'{}'`), mobileCaptured: text("mobile_captured"),
  avm: bigint("avm", { mode: "number" }), totalDebt: bigint("total_debt", { mode: "number" }), equity: bigint("equity", { mode: "number" }),
  ltv: real("ltv"), firstRate: real("first_rate"), lender: text("lender"), doNotMail: boolean("do_not_mail").notNull().default(false),
  suppressed: boolean("suppressed").notNull().default(false), consent: boolean("consent").notNull().default(false),
  consentSource: text("consent_source"), consentAt: ts("consent_at"), approved: boolean("approved").notNull().default(false),
  dataWarnings: text("data_warnings").array().notNull().default(sql`'{}'`),
  status: text("status", { enum: ["new", "in_progress", "booked", "callback", "declined", "removed", "exhausted"] }).notNull().default("new"),
  attempts: integer("attempts").notNull().default(0), lastCalledAt: ts("last_called_at"), nextCallAt: ts("next_call_at"),
  dncScrubbedAt: ts("dnc_scrubbed_at"), notes: text("notes"), createdAt: createdAt(),
}, (t) => [uniqueIndex("lead_phone_address_uq").on(t.phoneE164, t.address), index("lead_zip_idx").on(t.zip), index("lead_city_idx").on(t.city), index("lead_status_next_idx").on(t.status, t.nextCallAt)]);

export const campaign = pgTable("campaign", {
  id: id(), name: text("name").notNull(), zips: text("zips").array().notNull().default(sql`'{}'`), cities: text("cities").array().notNull().default(sql`'{}'`),
  variantMode: text("variant_mode", { enum: ["A", "B", "AB_alternate"] }).notNull().default("AB_alternate"),
  maxAttemptsPerLead: integer("max_attempts_per_lead").notNull().default(3), cellOnly: boolean("cell_only").notNull().default(true),
  includeDoNotMail: boolean("include_do_not_mail").notNull().default(false),
  /** filter = leads chosen by ZIP/city; selection = leads picked by hand on Leads (Bulk call). */
  kind: text("kind", { enum: ["filter", "selection"] }).notNull().default("filter"),
  /** Pace: most lines this campaign may hold at once, and most new dials per minute. Null = no own limit (system Max concurrent still applies). */
  maxLines: integer("max_lines"), maxPerMinute: integer("max_per_minute"),
  status: text("status", { enum: ["draft", "running", "paused", "completed", "stopped"] }).notNull().default("draft"),
  createdBy: text("created_by"), createdAt: createdAt(),
});

export const campaignLead = pgTable("campaign_lead", {
  campaignId: text("campaign_id").notNull().references(() => campaign.id, { onDelete: "cascade" }),
  leadId: text("lead_id").notNull().references(() => lead.id, { onDelete: "cascade" }),
  attemptNo: integer("attempt_no").notNull().default(0),
  state: text("state", { enum: ["pending", "queued", "dialing", "done", "skipped"] }).notNull().default("pending"),
  skipReason: text("skip_reason"), assignedVariant: text("assigned_variant", { enum: ["A", "B"] }),
}, (t) => [primaryKey({ columns: [t.campaignId, t.leadId] })]);

export const agentVersion = pgTable("agent_version", {
  id: id(), variant: text("variant", { enum: ["A", "B"] }).notNull(), version: text("version").notNull(), elevenAgentId: text("eleven_agent_id"),
  promptHash: text("prompt_hash").notNull(), active: boolean("active").notNull().default(false), createdAt: createdAt(),
}, (t) => [uniqueIndex("agent_active_uq").on(t.variant).where(sql`${t.active}`)]);

export const call = pgTable("call", {
  id: id(), leadId: text("lead_id").notNull().references(() => lead.id), campaignId: text("campaign_id").references(() => campaign.id),
  source: text("source", { enum: ["campaign", "call_now", "call_me", "seed"] }).notNull(), variant: text("variant", { enum: ["A", "B"] }).notNull(),
  agentVersionId: text("agent_version_id").references(() => agentVersion.id), dialedNumber: text("dialed_number").notNull(),
  mode: text("mode", { enum: ["test", "live"] }).notNull(), idempotencyKey: text("idempotency_key").notNull().unique(),
  twilioCallSid: text("twilio_call_sid"), elevenConversationId: text("eleven_conversation_id"),
  status: text("status", { enum: ["queued", "dialing", "ringing", "in_progress", "ended"] }).notNull().default("queued"),
  outcome: text("outcome", { enum: ["booked", "text_sent", "callback", "declined", "voicemail", "no_answer", "busy", "wrong_number", "removed", "failed", "timed_out"] }),
  outcomeSource: text("outcome_source", { enum: ["tool", "analysis", "twilio", "reconciler"] }), endedBy: text("ended_by"),
  startedAt: ts("started_at"), answeredAt: ts("answered_at"), endedAt: ts("ended_at"), durationSec: integer("duration_sec"),
  recordingUrl: text("recording_url"), transcript: jsonb("transcript"), analysis: jsonb("analysis"), qaChecks: jsonb("qa_checks"),
  offeredSlots: jsonb("offered_slots"), isSeeded: boolean("is_seeded").notNull().default(false), createdAt: createdAt(), updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("call_one_active_per_lead").on(t.leadId).where(sql`${t.status} in ('queued','dialing','ringing','in_progress')`),
  index("call_conv_idx").on(t.elevenConversationId), index("call_sid_idx").on(t.twilioCallSid),
  index("call_created_idx").on(t.createdAt), index("call_lead_idx").on(t.leadId),
]);

export const toolCall = pgTable("tool_call", {
  id: id(), callId: text("call_id").notNull().references(() => call.id, { onDelete: "cascade" }), name: text("name").notNull(),
  argsHash: text("args_hash").notNull(), args: jsonb("args"), result: jsonb("result"), at: ts("at").notNull().defaultNow(),
}, (t) => [uniqueIndex("toolcall_uq").on(t.callId, t.name, t.argsHash)]);

export const webhookEvent = pgTable("webhook_event", {
  provider: text("provider").notNull(), eventKey: text("event_key").notNull(), receivedAt: ts("received_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.provider, t.eventKey] })]);

export const sms = pgTable("sms", {
  id: id(), callId: text("call_id").references(() => call.id), leadId: text("lead_id").references(() => lead.id), to: text("to").notNull(), from: text("from"),
  body: text("body").notNull(), direction: text("direction", { enum: ["out", "in"] }).notNull(),
  status: text("status", { enum: ["logged_only", "queued", "sent", "delivered", "failed", "undelivered", "received"] }).notNull(),
  twilioSid: text("twilio_sid"), idempotencyKey: text("idempotency_key"), createdAt: createdAt(),
}, (t) => [uniqueIndex("sms_idem_uq").on(t.idempotencyKey), index("sms_sid_idx").on(t.twilioSid)]);

export const booking = pgTable("booking", {
  id: id(), leadId: text("lead_id").references(() => lead.id), callId: text("call_id").references(() => call.id), startAt: ts("start_at").notNull(),
  tz: text("tz").notNull().default("America/Los_Angeles"), durationMin: integer("duration_min").notNull().default(10),
  status: text("status", { enum: ["booked", "confirmed", "moved", "cancelled", "no_show", "done"] }).notNull().default("booked"),
  notes: text("notes"), createdBy: text("created_by", { enum: ["agent", "user"] }).notNull().default("agent"), createdAt: createdAt(),
}, (t) => [uniqueIndex("booking_slot_uq").on(t.startAt).where(sql`${t.status} in ('booked','confirmed','moved')`)]);

export const availability = pgTable("availability", {
  id: id(), weekday: integer("weekday"), date: date("date"), start: text("start").notNull(), end: text("end").notNull(),
  type: text("type", { enum: ["open", "blocked"] }).notNull().default("open"), tz: text("tz").notNull().default("America/Los_Angeles"), note: text("note"),
});

export const holiday = pgTable("holiday", { id: id(), date: date("date").notNull().unique(), name: text("name").notNull() });

export const dnc = pgTable("dnc", {
  id: id(), phoneE164: text("phone_e164").notNull().unique(), leadId: text("lead_id").references(() => lead.id),
  reason: text("reason", { enum: ["agent_request", "sms_stop", "manual", "import"] }).notNull(), callId: text("call_id"), createdBy: text("created_by"), createdAt: createdAt(),
});

export const setting = pgTable("setting", { key: text("key").primaryKey(), value: jsonb("value").notNull(), updatedAt: ts("updated_at").notNull().defaultNow() });

export const auditLog = pgTable("audit_log", {
  id: id(), actor: text("actor").notNull(), action: text("action").notNull(), entity: text("entity").notNull(), before: jsonb("before"), after: jsonb("after"), at: ts("at").notNull().defaultNow(),
});

export const cronRun = pgTable("cron_run", {
  id: id(), name: text("name").notNull(), startedAt: ts("started_at").notNull().defaultNow(), finishedAt: ts("finished_at"),
  ok: boolean("ok"), counts: jsonb("counts"), error: text("error"),
}, (t) => [index("cron_run_name_idx").on(t.name, t.startedAt)]);

/** Lease-based lock for cron jobs. Works behind a transaction pooler (no session state); expires on its own if a run dies. */
export const cronLock = pgTable("cron_lock", {
  name: text("name").primaryKey(), holder: text("holder").notNull(), lockedUntil: ts("locked_until").notNull(),
});

export const importBatch = pgTable("import_batch", {
  id: id(), filename: text("filename").notNull(), actor: text("actor").notNull(), mapping: jsonb("mapping"), report: jsonb("report").notNull(),
  rejectedCsv: text("rejected_csv"), createdAt: createdAt(),
});

/** Serverless-safe login throttle: one row per failed attempt, counted in a sliding window. */
export const rateLimit = pgTable("rate_limit", {
  id: id(), key: text("key").notNull(), at: ts("at").notNull().defaultNow(),
}, (t) => [index("rate_limit_key_idx").on(t.key, t.at)]);
