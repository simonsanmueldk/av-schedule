import { z } from "zod";
import { api, body, HttpError, zId } from "@/lib/api";
import { db } from "@/lib/db/client";

export const PATCH = api<{ id: string }>(async (req, { id }) => {
  zId.parse(id);
  const patch = await body(req, z.object({ status: z.enum(["draft", "published"]).optional(), name: z.string().trim().min(1).max(120).optional() }));
  const sql = db();
  const res = await sql`
    update schedules set
      name = coalesce(${patch.name ?? null}, name),
      status = coalesce(${patch.status ?? null}, status),
      published_at = case when ${patch.status ?? null}::text = 'published' then now()
                          when ${patch.status ?? null}::text = 'draft' then null else published_at end,
      updated_at = now()
    where id = ${id}`;
  if (!res.count) throw new HttpError(404, "Skemaet findes ikke.");
  return { ok: true };
});

/** Deletes a draft schedule: unlocked assignments in its meetings are removed. */
export const DELETE = api<{ id: string }>(async (_req, { id }) => {
  zId.parse(id);
  return db().begin(async (tx) => {
    const [s] = await tx<{ status: string }[]>`select status from schedules where id = ${id}`;
    if (!s) throw new HttpError(404, "Skemaet findes ikke.");
    if (s.status === "published") throw new HttpError(409, "Et offentliggjort skema skal gøres til kladde, før det kan slettes.");
    await tx`delete from assignments where not locked and meeting_id in (select id from meetings where schedule_id = ${id})`;
    await tx`update meetings set schedule_id = null where schedule_id = ${id}`;
    await tx`delete from schedules where id = ${id}`;
    return { ok: true };
  });
});
