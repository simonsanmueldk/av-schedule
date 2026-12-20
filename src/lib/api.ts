import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { SESSION_COOKIE, verifySessionToken } from "./auth/session";
import { RuleError } from "./schedule-rules";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

type Handler<P> = (req: NextRequest, params: P) => Promise<Response | unknown>;

function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser clients / same-origin GET
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Wraps a route handler with authentication, CSRF origin check and error mapping. */
export function api<P = Record<string, string>>(handler: Handler<P>) {
  return async (req: NextRequest, ctx: { params: Promise<P> }) => {
    try {
      const user = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
      if (!user) throw new HttpError(401, "Du skal være logget ind.");
      if (req.method !== "GET" && !sameOrigin(req)) throw new HttpError(403, "Ugyldig oprindelse for forespørgslen.");
      const params = (await ctx?.params) ?? ({} as P);
      const result = await handler(req, params);
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    return NextResponse.json({ error: err.message, details: err.details }, { status: err.status });
  }
  if (err instanceof RuleError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return NextResponse.json(
      { error: first?.message ?? "Ugyldige data.", details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }
  const pg = err as { code?: string; message?: string };
  if (pg?.code === "23505") return NextResponse.json({ error: "Der findes allerede en post med det navn eller den dato." }, { status: 409 });
  if (pg?.code === "23503") return NextResponse.json({ error: "Posten er i brug og kan ikke slettes." }, { status: 409 });
  if (pg?.code === "23514" || pg?.code === "22P02" || pg?.code === "22007")
    return NextResponse.json({ error: "Ugyldige data." }, { status: 400 });
  console.error(err);
  return NextResponse.json({ error: "Der opstod en uventet fejl. Prøv igen." }, { status: 500 });
}

export async function body<T extends z.ZodType>(req: NextRequest, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Forespørgslen indeholder ikke gyldig JSON.");
  }
  return schema.parse(raw);
}

export function query<T extends z.ZodType>(req: NextRequest, schema: T): z.infer<T> {
  return schema.parse(Object.fromEntries(req.nextUrl.searchParams.entries()));
}

// Shared validators
export const zId = z.string().uuid({ message: "Ugyldigt id." });
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Ugyldig dato." });
export const zTime = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, { message: "Ugyldigt tidspunkt." });
export const zColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, { message: "Ugyldig farve." });
export const zRange = z
  .object({ start: zDate, end: zDate })
  .refine((r) => r.end >= r.start, { message: "Slutdatoen skal være efter startdatoen." });
