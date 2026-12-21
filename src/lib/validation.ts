import { z } from "zod";
import { zColor, zDate, zId } from "./api";

export const roleSchema = z.object({
  name: z.string().trim().min(1, "Rollen skal have et navn.").max(80, "Navnet må højst være 80 tegn."),
  description: z.string().trim().max(500).nullable().optional(),
  color: zColor,
  rotation: z.enum(["weekly", "meeting"]).optional(),
  requiredCount: z.number().int().min(1, "Mindst 1 person.").max(20, "Højst 20 personer."),
  active: z.boolean(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7),
  compatibleWith: z.array(zId).max(100),
  partners: z.array(zId).max(100),
});

export const memberSchema = z.object({
  name: z.string().trim().min(1, "Personen skal have et navn.").max(120),
  gender: z.enum(["bror", "soster"], { message: "Vælg Bror eller Søster." }),
  active: z.boolean(),
  notes: z.string().trim().max(2000).nullable().optional(),
  maxPerMonth: z.number().int().min(1).max(31).nullable().optional(),
  allowedWeekdays: z.array(z.number().int().min(0).max(6)).max(7).nullable().optional(),
  qualifications: z.array(zId).max(100),
  priority: z.enum(["low", "normal", "high"]).optional(),
  spouseRule: z
    .object({
      spouseId: zId,
      enabled: z.boolean(),
      roleIds: z.array(zId).min(1, "Vælg mindst én rolle, som begrænsningen gælder for."),
      partnerRoleIds: z.array(zId).min(1, "Vælg mindst én rolle til ægtefællen."),
    })
    .nullable(),
});

export const absenceSchema = z
  .object({
    memberId: zId,
    kind: z.enum(["single", "range", "recurring"]),
    startDate: zDate,
    endDate: zDate.nullable().optional(),
    weekday: z.number().int().min(0).max(6).nullable().optional(),
    intervalWeeks: z.number().int().min(1).max(12).nullable().optional(),
    reason: z.string().trim().max(300).nullable().optional(),
  })
  .refine((a) => a.kind !== "range" || !!a.endDate, { message: "Angiv en slutdato.", path: ["endDate"] })
  .refine((a) => !a.endDate || a.kind === "single" || a.endDate >= a.startDate, {
    message: "Slutdatoen skal være efter startdatoen.",
    path: ["endDate"],
  })
  .refine((a) => a.kind !== "recurring" || a.weekday != null, { message: "Vælg en ugedag.", path: ["weekday"] });
