import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

const ADMIN = "postgres://postgres:lwf@localhost:54329/postgres";
const NAME = process.env.TEST_DB_NAME ?? "lwf_alex_test";
const TEST = `postgres://postgres:lwf@localhost:54329/${NAME}`;
export default async function setup() {
  const admin = postgres(ADMIN, { max: 1, onnotice: () => {} });
  const r = await admin`select 1 from pg_database where datname = ${NAME}`;
  if (r.length === 0) await admin.unsafe(`create database "${NAME}"`);
  await admin.end();
  const c = postgres(TEST, { max: 1, onnotice: () => {} });
  await migrate(drizzle(c), { migrationsFolder: "./src/db/migrations" });
  await c.end();
}
