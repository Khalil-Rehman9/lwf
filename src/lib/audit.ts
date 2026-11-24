import { db, schema } from "@/db";
import type { Db } from "@/db";
export async function audit(actor: string, action: string, entity: string, before: unknown, after: unknown, tx: Pick<Db, "insert"> = db) {
  await tx.insert(schema.auditLog).values({ actor, action, entity, before: before ?? null, after: after ?? null });
}
