import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgTransaction } from "drizzle-orm/pg-core";
import type { NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import { Pool } from "pg";
import * as schema from "./schema";

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
export type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;
export type DbOrTx = Db | Tx;

const globalForDb = globalThis as unknown as {
  __arnicPool?: Pool;
  __arnicDb?: Db;
};

export function createDb(connectionString: string): { pool: Pool; db: Db } {
  const pool = new Pool({ connectionString, max: 10 });
  const db = drizzle({ client: pool, schema, casing: "snake_case" });
  return { pool, db };
}

function connect(): Db {
  if (!globalForDb.__arnicDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const { pool, db } = createDb(url);
    globalForDb.__arnicPool = pool;
    globalForDb.__arnicDb = db;
  }
  return globalForDb.__arnicDb;
}

export const db: Db = new Proxy({} as Db, {
  get(_target, prop, receiver) {
    return Reflect.get(connect(), prop, receiver);
  },
});

export async function closeDb(): Promise<void> {
  await globalForDb.__arnicPool?.end();
  globalForDb.__arnicPool = undefined;
  globalForDb.__arnicDb = undefined;
}

export { schema };
