import { z } from "zod";
import { api, body, zId } from "@/lib/api";
import { applyManualChanges } from "@/lib/services/scheduling";

export const PUT = api(async (req) => {
  const input = await body(
    req,
    z.object({
      meetingId: zId,
      roleId: zId,
      slot: z.number().int().min(0).max(19),
      memberId: zId.nullable(),
      force: z.boolean().optional(),
    }),
  );
  return applyManualChanges([{ meetingId: input.meetingId, roleId: input.roleId, slot: input.slot, memberId: input.memberId }], !!input.force);
});
