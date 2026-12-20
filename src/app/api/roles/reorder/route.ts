import { z } from "zod";
import { api, body, zId } from "@/lib/api";
import { db } from "@/lib/db/client";
import { reorderRoles } from "@/lib/db/roles";

export const POST = api(async (req) => {
  const { ids } = await body(req, z.object({ ids: z.array(zId).max(200) }));
  await db().begin((tx) => reorderRoles(tx, ids));
  return { ok: true };
});
