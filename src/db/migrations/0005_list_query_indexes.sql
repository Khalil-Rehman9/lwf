CREATE INDEX "call_created_idx" ON "call" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "call_lead_idx" ON "call" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "lead_status_next_idx" ON "lead" USING btree ("status","next_call_at");