import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { E2E_DATABASE_URL } from "../../playwright.config";

/** Rebuilds the e2e database from migrations and seeds it before the browser tests run. */
export default async function globalSetup() {
  const admin = new Client({ connectionString: E2E_DATABASE_URL.replace(/\/[^/]+$/, "/postgres") });
  await admin.connect();
  const exists = await admin.query("select 1 from pg_database where datname = 'arnic_dtr_e2e'");
  if (!exists.rowCount) await admin.query("create database arnic_dtr_e2e");
  await admin.end();

  const reset = new Client({ connectionString: E2E_DATABASE_URL });
  await reset.connect();
  await reset.query(
    "DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;",
  );
  await reset.end();

  const env = {
    ...process.env,
    DATABASE_URL: E2E_DATABASE_URL,
    DATABASE_URL_MIGRATOR: E2E_DATABASE_URL,
    BETTER_AUTH_URL: "http://localhost:3100",
  };
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], { env, stdio: "inherit" });
  execFileSync("npx", ["tsx", "tests/e2e/seed.ts"], { env, stdio: "inherit" });
}
