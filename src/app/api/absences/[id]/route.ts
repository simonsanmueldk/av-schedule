import { api, body, HttpError, zId } from "@/lib/api";
import { db } from "@/lib/db/client";
import { deleteAbsence, updateAbsence } from "@/lib/db/absences";
import { absenceSchema } from "@/lib/validation";

export const PATCH = api<{ id: string }>(async (req, { id }) => {
  zId.parse(id);
  const input = await body(req, absenceSchema);
  if (!(await updateAbsence(db(), id, input))) throw new HttpError(404, "Fraværet findes ikke.");
  return { ok: true };
});

export const DELETE = api<{ id: string }>(async (_req, { id }) => {
  zId.parse(id);
  if (!(await deleteAbsence(db(), id))) throw new HttpError(404, "Fraværet findes ikke.");
  return { ok: true };
});
