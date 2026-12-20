import { api } from "@/lib/api";
import { db } from "@/lib/db/client";
import { listSchedules } from "@/lib/db/assignments";

export const GET = api(async () => listSchedules(db()));
