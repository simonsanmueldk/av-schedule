import { z } from "zod";
import { api, body, query, zDate } from "@/lib/api";
import { absenceSchema } from "@/lib/validation";
import { db } from "@/lib/db/client";
import { createAbsence, listAbsences } from "@/lib/db/absences";

export const GET = api(async (req) => {
  const q = query(req, z.object({ start: zDate.optional(), end: zDate.optional() }));
  return listAbsences(db(), q.start && q.end ? { start: q.start, end: q.end } : undefined);
});

export const POST = api(async (req) => {
  const input = await body(req, absenceSchema);
  return { id: await createAbsence(db(), input) };
});
