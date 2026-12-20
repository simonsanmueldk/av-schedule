import { api, body, HttpError, zId } from "@/lib/api";
import { db } from "@/lib/db/client";
import { deleteMember, updateMember } from "@/lib/db/members";
import { todayISO } from "@/lib/dates";
import { memberSchema } from "@/lib/validation";

export const PATCH = api<{ id: string }>(async (req, { id }) => {
  zId.parse(id);
  const input = await body(req, memberSchema);
  if (input.spouseRule?.spouseId === id) throw new HttpError(400, "En person kan ikke være sin egen ægtefælle.");
  const ok = await db().begin((tx) => updateMember(tx, id, input));
  if (!ok) throw new HttpError(404, "Personen findes ikke.");
  return { ok: true };
});

export const DELETE = api<{ id: string }>(async (_req, { id }) => {
  zId.parse(id);
  const result = await db().begin((tx) => deleteMember(tx, id, todayISO()));
  if (result === "missing") throw new HttpError(404, "Personen findes ikke.");
  return { result };
});
