CREATE TABLE "rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead" ALTER COLUMN "suppressed" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "sms" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
CREATE INDEX "rate_limit_key_idx" ON "rate_limit" USING btree ("key","at");--> statement-breakpoint
CREATE UNIQUE INDEX "sms_idem_uq" ON "sms" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "sms_sid_idx" ON "sms" USING btree ("twilio_sid");