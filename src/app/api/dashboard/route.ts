import { api } from "@/lib/api";
import { dashboard } from "@/lib/services/dashboard";

export const GET = api(async () => dashboard());
