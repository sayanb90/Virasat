/**
 * legaCrypt - Database migrations.
 *
 * Append only. Each migration runs once, in order, inside a transaction, and
 * is recorded in `schema_migrations`. Never edit one that has shipped: add
 * the next. Run at every server start (lib/persistence/postgres.ts) and by
 * `npm run db:migrate`.
 */

import type { ClientBase } from "pg";

export interface Migration {
  id: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    id: "0001_records",
    sql: `
      CREATE TABLE records (
        store      text        NOT NULL,
        key        text        NOT NULL,
        value      jsonb       NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (store, key)
      );
    `,
  },
];

/** Applies every migration not yet applied. Returns the ids it applied. */
export async function migrate(client: ClientBase): Promise<string[]> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         text        PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const { rows } = await client.query<{ id: string }>("SELECT id FROM schema_migrations");
  const done = new Set(rows.map((r) => r.id));
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await client.query("BEGIN");
    try {
      await client.query(m.sql);
      await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [m.id]);
      await client.query("COMMIT");
      applied.push(m.id);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw new Error(`Migration ${m.id} failed: ${(err as Error).message}`);
    }
  }
  return applied;
}
