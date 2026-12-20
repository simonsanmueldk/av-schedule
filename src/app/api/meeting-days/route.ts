import { z } from "zod";
import { api, body, zTime } from "@/lib/api";
import { db } from "@/lib/db/client";
import { getMeetingDays, setMeetingDays } from "@/lib/db/meetings";

export const GET = api(async () => getMeetingDays(db()));

export const PUT = api(async (req) => {
  const { days } = await body(
    req,
    z.object({
      days: z
        .array(z.object({ weekday: z.number().int().min(0).max(6), active: z.boolean(), startTime: zTime }))
        .min(1)
        .max(7)
        .refine((d) => new Set(d.map((x) => x.weekday)).size === d.length, { message: "Hver ugedag må kun optræde én gang." }),
    }),
  );
  await db().begin((tx) => setMeetingDays(tx, days));
  return getMeetingDays(db());
});
