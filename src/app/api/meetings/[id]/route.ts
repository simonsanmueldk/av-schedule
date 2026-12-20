import { z } from "zod";
import { api, body, HttpError, zDate, zId, zTime } from "@/lib/api";
import { db } from "@/lib/db/client";
import { deleteExtraMeeting, getMeeting, updateMeeting } from "@/lib/db/meetings";

const patchSchema = z.object({
  date: zDate.optional(),
  startTime: zTime.optional(),
  status: z.enum(["scheduled", "cancelled"]).optional(),
  title: z.string().trim().max(120).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  locked: z.boolean().optional(),
  overrides: z.array(z.object({ roleId: zId, count: z.number().int().min(0).max(20) })).max(100).nullable().optional(),
});

export const PATCH = api<{ id: string }>(async (req, { id }) => {
  zId.parse(id);
  const patch = await body(req, patchSchema);
  const ok = await db().begin(async (tx) => {
    const m = await getMeeting(tx, id);
    if (!m) return false;
    return updateMeeting(tx, id, patch);
  });
  if (!ok) throw new HttpError(404, "Mødet findes ikke.");
  return { ok: true };
});

export const DELETE = api<{ id: string }>(async (_req, { id }) => {
  zId.parse(id);
  const r = await deleteExtraMeeting(db(), id);
  if (r === "missing") throw new HttpError(404, "Mødet findes ikke.");
  if (r === "not_extra") throw new HttpError(400, "Faste møder kan ikke slettes – aflys mødet i stedet.");
  return { ok: true };
});
