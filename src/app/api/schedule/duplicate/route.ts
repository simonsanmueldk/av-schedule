import { z } from "zod";
import { api, body, zDate } from "@/lib/api";
import { duplicate } from "@/lib/services/scheduling";

export const POST = api(async (req) => {
  const input = await body(
    req,
    z
      .object({ sourceStart: zDate, sourceEnd: zDate, targetStart: zDate, targetEnd: zDate, confirmPublished: z.boolean().optional() })
      .refine((r) => r.sourceEnd >= r.sourceStart && r.targetEnd >= r.targetStart, { message: "Ugyldig periode." }),
  );
  return duplicate(input);
});
