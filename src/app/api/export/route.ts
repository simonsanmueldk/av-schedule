import { z } from "zod";
import { api, query, zDate } from "@/lib/api";
import { db } from "@/lib/db/client";
import { getSettings } from "@/lib/db/settings";
import { exportTable, toCsv, toPdf, toXlsx } from "@/lib/services/export";

export const GET = api(async (req) => {
  const q = query(
    req,
    z.object({
      format: z.enum(["csv", "xlsx", "pdf"]),
      start: zDate,
      end: zDate,
      published: z.enum(["0", "1"]).optional(),
    }),
  );
  const settings = await getSettings(db());
  const table = await exportTable(q.start, q.end, { onlyPublished: q.published === "1" });
  const base = `av-skema-${q.start}-${q.end}`;
  if (q.format === "csv") {
    return new Response(toCsv(table, settings.export.csvSeparator), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${base}.csv"` },
    });
  }
  if (q.format === "xlsx") {
    const buf = await toXlsx(table);
    return new Response(new Uint8Array(buf), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${base}.xlsx"`,
      },
    });
  }
  const pdf = await toPdf(table, settings.export.pdfOrientation);
  return new Response(new Uint8Array(pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${base}.pdf"` },
  });
});
