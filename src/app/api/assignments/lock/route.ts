import { z } from "zod";
import { api, body, zId } from "@/lib/api";
import { db } from "@/lib/db/client";
import { setAssignmentLock } from "@/lib/db/assignments";

export const PATCH = api(async (req) => {
  const input = await body(req, z.object({ meetingId: zId, roleId: zId, slot: z.number().int().min(0).max(19), locked: z.boolean() }));
  await setAssignmentLock(db(), input);
  return { ok: true };
});
