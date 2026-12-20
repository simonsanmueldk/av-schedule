import { z } from "zod";
import { api, body } from "@/lib/api";
import { db } from "@/lib/db/client";
import { getSettings, saveSettings } from "@/lib/db/settings";

const weight = z.number().min(0).max(50);
const schema = z.object({
  scheduling: z
    .object({
      weights: z.object({ fairness: weight, consecutive: weight, roleRotation: weight, weekdayBalance: weight, multiRole: weight }),
      historyMonths: z.number().int().min(0).max(24),
      timeLimitMs: z.number().int().min(500).max(20000),
    })
    .optional(),
  appearance: z.object({ theme: z.enum(["system", "light", "dark"]) }).optional(),
  sheets: z
    .object({
      spreadsheetId: z
        .string()
        .trim()
        .max(200)
        .transform((v) => v.match(/\/d\/([a-zA-Z0-9-_]+)/)?.[1] ?? v)
        .refine((v) => v === "" || /^[a-zA-Z0-9-_]+$/.test(v), { message: "Ugyldigt regneark-id." }),
      sheetName: z.string().trim().min(1, "Angiv et fanenavn.").max(100),
    })
    .optional(),
  export: z
    .object({
      title: z.string().trim().max(120),
      csvSeparator: z.enum([";", ","]),
      includeTime: z.boolean(),
      pdfOrientation: z.enum(["landscape", "portrait"]),
    })
    .optional(),
});

export const GET = api(async () => getSettings(db()));

export const PUT = api(async (req) => {
  const patch = await body(req, schema);
  return saveSettings(db(), patch);
});
