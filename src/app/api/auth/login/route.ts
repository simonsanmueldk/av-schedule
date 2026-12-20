import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { checkCredentials, clearFailures, isThrottled, registerFailure } from "@/lib/auth/credentials";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { errorResponse } from "@/lib/api";

const schema = z.object({ username: z.string().max(200), password: z.string().max(500) });

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    if (isThrottled(ip)) {
      return NextResponse.json({ error: "For mange forsøg. Vent 15 minutter, og prøv igen." }, { status: 429 });
    }
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Udfyld brugernavn og adgangskode." }, { status: 400 });
    const { username, password } = parsed.data;
    if (!checkCredentials(username.trim(), password)) {
      registerFailure(ip);
      return NextResponse.json({ error: "Forkert brugernavn eller adgangskode." }, { status: 401 });
    }
    clearFailures(ip);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, await createSessionToken(username.trim()), sessionCookieOptions());
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}
