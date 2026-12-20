import { z } from "zod";
import { api, body, zId } from "@/lib/api";
import { swapSlots } from "@/lib/services/scheduling";

const slot = z.object({ meetingId: zId, roleId: zId, slot: z.number().int().min(0).max(19) });

export const POST = api(async (req) => {
  const { a, b, force } = await body(req, z.object({ a: slot, b: slot, force: z.boolean().optional() }));
  return swapSlots(a, b, !!force);
});
