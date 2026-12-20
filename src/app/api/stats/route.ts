import { z } from "zod";
import { api, query, zDate, zId } from "@/lib/api";
import { statistics } from "@/lib/services/stats";

export const GET = api(async (req) => {
  const q = query(
    req,
    z
      .object({
        start: zDate,
        end: zDate,
        // Empty strings mean "no filter" – checked first so "" is never coerced to 0 (søndag).
        memberId: z.literal("").transform(() => undefined).or(zId).optional(),
        roleId: z.literal("").transform(() => undefined).or(zId).optional(),
        weekday: z.literal("").transform(() => undefined).or(z.coerce.number().int().min(0).max(6)).optional(),
      })
      .refine((r) => r.end >= r.start, { message: "Slutdatoen skal være efter startdatoen." }),
  );
  return statistics(q);
});
