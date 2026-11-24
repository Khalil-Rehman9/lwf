CREATE TABLE "cron_run" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"ok" boolean,
	"counts" jsonb,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "import_batch" (
	"id" text PRIMARY KEY NOT NULL,
	"filename" text NOT NULL,
	"actor" text NOT NULL,
	"mapping" jsonb,
	"report" jsonb NOT NULL,
	"rejected_csv" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "call" ADD COLUMN "offered_slots" jsonb;--> statement-breakpoint
CREATE INDEX "cron_run_name_idx" ON "cron_run" USING btree ("name","started_at");