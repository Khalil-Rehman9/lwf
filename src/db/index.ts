import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { env } from "../lib/env";

const g = globalThis as unknown as { __sql?: ReturnType<typeof postgres> };
const url = env("DATABASE_URL") ?? "postgres://postgres:lwf@localhost:54329/lwf_alex";
// Supavisor (transaction pooler) hangs when postgres.js pipelines several queries on one connection.
export const sql = g.__sql ?? postgres(url, { max: process.env.NODE_ENV === "production" ? 5 : 10, max_pipeline: 1, prepare: false, connect_timeout: 10, idle_timeout: 20, max_lifetime: 300 });
if (process.env.NODE_ENV !== "production") g.__sql = sql;
export const db = drizzle(sql, { schema });
export type Db = typeof db;
export { schema };
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Exec = Db | Tx;
/** Postgres unique violation (23505), also when wrapped by drizzle. */
export function isUniqueViolation(e: unknown): boolean {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === "23505" || x?.cause?.code === "23505";
}
