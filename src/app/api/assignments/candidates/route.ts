import { z } from "zod";
import { api, query, zId } from "@/lib/api";
import { candidatesFor } from "@/lib/services/scheduling";

export const GET = api(async (req) => {
  const q = query(req, z.object({ meetingId: zId, roleId: zId, slot: z.coerce.number().int().min(0).max(19) }));
  return candidatesFor(q);
});
