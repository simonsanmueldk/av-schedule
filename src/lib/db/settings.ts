import "server-only";
import type { Tx } from "./client";
import { mergeSettings } from "../settings-defaults";
import type { Settings } from "../types";

export async function getSettings(sql: Tx): Promise<Settings> {
  const rows = await sql<{ key: string; value: unknown }[]>`select key, value from app_settings`;
  return mergeSettings(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}

export async function saveSettings(sql: Tx, patch: Partial<Settings>) {
  const current = await getSettings(sql);
  const next = mergeSettings({ ...current, ...patch });
  for (const key of Object.keys(patch) as Array<keyof Settings>) {
    await sql`insert into app_settings (key, value) values (${key}, ${sql.json(JSON.parse(JSON.stringify(next[key])))})
      on conflict (key) do update set value = excluded.value, updated_at = now()`;
  }
  return next;
}
