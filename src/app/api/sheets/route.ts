import { z } from "zod";
import { api, body, zRange } from "@/lib/api";
import { sheetsStatus, syncToSheets } from "@/lib/services/sheets";

export const GET = api(async () => sheetsStatus());

export const POST = api(async (req) => {
  const raw = await body(req, z.object({ start: z.string(), end: z.string(), force: z.boolean().optional() }));
  const { start, end } = zRange.parse(raw);
  return syncToSheets(start, end, !!raw.force);
});
