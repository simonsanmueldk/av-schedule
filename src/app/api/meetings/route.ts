import { z } from "zod";
import { api, body, zDate, zTime } from "@/lib/api";
import { db } from "@/lib/db/client";
import { createExtraMeeting } from "@/lib/db/meetings";

export const POST = api(async (req) => {
  const input = await body(
    req,
    z.object({
      date: zDate,
      startTime: zTime,
      title: z.string().trim().max(120).nullable().optional(),
      note: z.string().trim().max(500).nullable().optional(),
    }),
  );
  return { id: await createExtraMeeting(db(), input) };
});
