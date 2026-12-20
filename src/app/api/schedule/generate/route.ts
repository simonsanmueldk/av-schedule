import { z } from "zod";
import { api, body, zDate, zId } from "@/lib/api";
import { generate } from "@/lib/services/scheduling";
import { diffDays } from "@/lib/dates";

export const POST = api(async (req) => {
  const input = await body(
    req,
    z
      .object({
        start: zDate,
        end: zDate,
        meetingIds: z.array(zId).max(500).optional(),
        confirmPublished: z.boolean().optional(),
      })
      .refine((r) => r.end >= r.start, { message: "Slutdatoen skal være efter startdatoen." })
      .refine((r) => diffDays(r.start, r.end) <= 366, { message: "Perioden må højst være ét år." }),
  );
  return generate(input);
});
