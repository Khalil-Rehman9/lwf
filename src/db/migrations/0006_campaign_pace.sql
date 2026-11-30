ALTER TABLE "campaign" ADD COLUMN "kind" text DEFAULT 'filter' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "max_lines" integer;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "max_per_minute" integer;