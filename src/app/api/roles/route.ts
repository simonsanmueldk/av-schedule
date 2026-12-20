import { api, body } from "@/lib/api";
import { roleSchema } from "@/lib/validation";
import { db } from "@/lib/db/client";
import { createRole, listRoles } from "@/lib/db/roles";

export const GET = api(async () => listRoles(db()));

export const POST = api(async (req) => {
  const input = await body(req, roleSchema);
  const id = await db().begin((tx) => createRole(tx, input));
  return { id };
});
