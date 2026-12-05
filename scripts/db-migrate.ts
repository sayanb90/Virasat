/**
 * npm run db:migrate — applies the database migrations to DATABASE_URL.
 *
 * The server also does this at start; this is for running them on their own
 * (before a deploy, or to check a new database).
 */
import { Client } from "pg";
import { migrate } from "../lib/persistence/migrations";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL.");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const applied = await migrate(client);
    console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Up to date.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
