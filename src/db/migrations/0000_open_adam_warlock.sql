CREATE TABLE "agent_version" (
	"id" text PRIMARY KEY NOT NULL,
	"variant" text NOT NULL,
	"version" text NOT NULL,
	"eleven_agent_id" text,
	"prompt_hash" text NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" text PRIMARY KEY NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "availability" (
	"id" text PRIMARY KEY NOT NULL,
	"weekday" integer,
	"date" date,
	"start" text NOT NULL,
	"end" text NOT NULL,
	"type" text DEFAULT 'open' NOT NULL,
	"tz" text DEFAULT 'America/Los_Angeles' NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "booking" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text,
	"call_id" text,
	"start_at" timestamp with time zone NOT NULL,
	"tz" text DEFAULT 'America/Los_Angeles' NOT NULL,
	"duration_min" integer DEFAULT 10 NOT NULL,
	"status" text DEFAULT 'booked' NOT NULL,
	"notes" text,
	"created_by" text DEFAULT 'agent' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "call" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text NOT NULL,
	"campaign_id" text,
	"source" text NOT NULL,
	"variant" text NOT NULL,
	"agent_version_id" text,
	"dialed_number" text NOT NULL,
	"mode" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"twilio_call_sid" text,
	"eleven_conversation_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"outcome" text,
	"outcome_source" text,
	"ended_by" text,
	"started_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"duration_sec" integer,
	"recording_url" text,
	"transcript" jsonb,
	"analysis" jsonb,
	"qa_checks" jsonb,
	"is_seeded" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "call_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "campaign" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"zips" text[] DEFAULT '{}' NOT NULL,
	"cities" text[] DEFAULT '{}' NOT NULL,
	"variant_mode" text DEFAULT 'AB_alternate' NOT NULL,
	"max_attempts_per_lead" integer DEFAULT 3 NOT NULL,
	"cell_only" boolean DEFAULT true NOT NULL,
	"include_do_not_mail" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_lead" (
	"campaign_id" text NOT NULL,
	"lead_id" text NOT NULL,
	"attempt_no" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"skip_reason" text,
	"assigned_variant" text,
	CONSTRAINT "campaign_lead_campaign_id_lead_id_pk" PRIMARY KEY("campaign_id","lead_id")
);
--> statement-breakpoint
CREATE TABLE "dnc" (
	"id" text PRIMARY KEY NOT NULL,
	"phone_e164" text NOT NULL,
	"lead_id" text,
	"reason" text NOT NULL,
	"call_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dnc_phone_e164_unique" UNIQUE("phone_e164")
);
--> statement-breakpoint
CREATE TABLE "holiday" (
	"id" text PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "holiday_date_unique" UNIQUE("date")
);
--> statement-breakpoint
CREATE TABLE "lead" (
	"id" text PRIMARY KEY NOT NULL,
	"source_file" text,
	"owner_names" text NOT NULL,
	"first_names" text[] DEFAULT '{}' NOT NULL,
	"address" text NOT NULL,
	"city" text NOT NULL,
	"state" text DEFAULT 'CA' NOT NULL,
	"zip" text NOT NULL,
	"property_type" text,
	"year_built" integer,
	"phone_e164" text NOT NULL,
	"phone_type" text DEFAULT 'unknown' NOT NULL,
	"alt_phones" text[] DEFAULT '{}' NOT NULL,
	"mobile_captured" text,
	"avm" bigint,
	"total_debt" bigint,
	"equity" bigint,
	"ltv" real,
	"first_rate" real,
	"lender" text,
	"do_not_mail" boolean DEFAULT false NOT NULL,
	"suppressed" boolean DEFAULT true NOT NULL,
	"consent" boolean DEFAULT false NOT NULL,
	"consent_source" text,
	"consent_at" timestamp with time zone,
	"approved" boolean DEFAULT false NOT NULL,
	"data_warnings" text[] DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_called_at" timestamp with time zone,
	"next_call_at" timestamp with time zone,
	"dnc_scrubbed_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sms" (
	"id" text PRIMARY KEY NOT NULL,
	"call_id" text,
	"lead_id" text,
	"to" text NOT NULL,
	"from" text,
	"body" text NOT NULL,
	"direction" text NOT NULL,
	"status" text NOT NULL,
	"twilio_sid" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_call" (
	"id" text PRIMARY KEY NOT NULL,
	"call_id" text NOT NULL,
	"name" text NOT NULL,
	"args_hash" text NOT NULL,
	"args" jsonb,
	"result" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "webhook_event" (
	"provider" text NOT NULL,
	"event_key" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_event_provider_event_key_pk" PRIMARY KEY("provider","event_key")
);
--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_call_id_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."call"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call" ADD CONSTRAINT "call_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call" ADD CONSTRAINT "call_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call" ADD CONSTRAINT "call_agent_version_id_agent_version_id_fk" FOREIGN KEY ("agent_version_id") REFERENCES "public"."agent_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_lead" ADD CONSTRAINT "campaign_lead_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_lead" ADD CONSTRAINT "campaign_lead_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc" ADD CONSTRAINT "dnc_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms" ADD CONSTRAINT "sms_call_id_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."call"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms" ADD CONSTRAINT "sms_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_call" ADD CONSTRAINT "tool_call_call_id_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."call"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_active_uq" ON "agent_version" USING btree ("variant") WHERE "agent_version"."active";--> statement-breakpoint
CREATE UNIQUE INDEX "booking_slot_uq" ON "booking" USING btree ("start_at") WHERE "booking"."status" in ('booked','confirmed','moved');--> statement-breakpoint
CREATE UNIQUE INDEX "call_one_active_per_lead" ON "call" USING btree ("lead_id") WHERE "call"."status" in ('queued','dialing','ringing','in_progress');--> statement-breakpoint
CREATE INDEX "call_conv_idx" ON "call" USING btree ("eleven_conversation_id");--> statement-breakpoint
CREATE INDEX "call_sid_idx" ON "call" USING btree ("twilio_call_sid");--> statement-breakpoint
CREATE UNIQUE INDEX "lead_phone_address_uq" ON "lead" USING btree ("phone_e164","address");--> statement-breakpoint
CREATE INDEX "lead_zip_idx" ON "lead" USING btree ("zip");--> statement-breakpoint
CREATE INDEX "lead_city_idx" ON "lead" USING btree ("city");--> statement-breakpoint
CREATE UNIQUE INDEX "toolcall_uq" ON "tool_call" USING btree ("call_id","name","args_hash");