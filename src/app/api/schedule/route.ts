import { api, query, zRange } from "@/lib/api";
import { scheduleView } from "@/lib/services/scheduling";

export const GET = api(async (req) => {
  const { start, end } = query(req, zRange);
  return scheduleView(start, end);
});
