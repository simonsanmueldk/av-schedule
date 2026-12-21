import "server-only";
import postgres from "postgres";

declare global {
  var __avSql: postgres.Sql | undefined;
}

function create() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL er ikke sat. Se README for opsætning af Supabase.");
  return postgres(url, {
    // Supabase transaction pooler (port 6543) does not support prepared statements
    prepare: false,
    // Supabase transaction pooling: only one outstanding query per connection.
    max_pipeline: 1,
    connect_timeout: 8,
    queue_timeout: 10,
    query_timeout: 20,
    max: Number(process.env.DATABASE_POOL_SIZE ?? 5),
    idle_timeout: 20,
    transform: postgres.camel,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require",
    types: {
      // Keep DATE columns as 'YYYY-MM-DD' strings
      date: {
        to: 1082,
        from: [1082],
        serialize: (x: string) => x,
        parse: (x: string) => x,
      },
    },
  });
}

export function db(): postgres.Sql {
  if (!globalThis.__avSql) globalThis.__avSql = create();
  return globalThis.__avSql;
}

export type Tx = postgres.TransactionSql | postgres.Sql;
