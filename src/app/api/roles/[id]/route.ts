import { api, body, HttpError, zId } from "@/lib/api";
import { db } from "@/lib/db/client";
import { deleteRole, updateRole } from "@/lib/db/roles";
import { todayISO } from "@/lib/dates";
import { roleSchema } from "@/lib/validation";

export const PATCH = api<{ id: string }>(async (req, { id }) => {
  zId.parse(id);
  const input = await body(req, roleSchema);
  const ok = await db().begin((tx) => updateRole(tx, id, input));
  if (!ok) throw new HttpError(404, "Rollen findes ikke.");
  return { ok: true };
});

export const DELETE = api<{ id: string }>(async (_req, { id }) => {
  zId.parse(id);
  const result = await db().begin((tx) => deleteRole(tx, id, todayISO()));
  if (result === "missing") throw new HttpError(404, "Rollen findes ikke.");
  return { result };
});
