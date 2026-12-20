// Applies supabase/migrations/*.sql in order (tracked in schema_migrations).
// Usage: DATABASE_URL=postgres://... node scripts/migrate.mjs
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

try { process.loadEnvFile?.(".env.local"); } catch {}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL mangler.");
  process.exit(1);
}
const sql = postgres(url, { max: 1, prepare: false, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require", onnotice: () => {} });
const dir = path.join(import.meta.dirname, "..", "supabase", "migrations");
try {
  await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    const text = await readFile(path.join(dir, f), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into schema_migrations (name) values (${f})`;
    });
    console.log(`✓ ${f}`);
  }
  console.log("Databasen er opdateret.");
} catch (e) {
  console.error("Migrering fejlede:", e.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
