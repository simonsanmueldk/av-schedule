import "server-only";
import { createHash } from "node:crypto";
import { SignJWT, importPKCS8 } from "jose";
import { db } from "../db/client";
import { getSettings } from "../db/settings";
import { HttpError } from "../api";
import { exportTable } from "./export";

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export function sheetsConfigured(): { ok: boolean; email: string | null } {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? null;
  return { ok: !!email && !!process.env.GOOGLE_PRIVATE_KEY, email };
}

async function accessToken(): Promise<string> {
  const { ok, email } = sheetsConfigured();
  if (!ok) throw new HttpError(400, "Google Sheets er ikke sat op på serveren. Angiv GOOGLE_SERVICE_ACCOUNT_EMAIL og GOOGLE_PRIVATE_KEY.");
  const key = await importPKCS8(process.env.GOOGLE_PRIVATE_KEY!.replace(/\\n/g, "\n"), "RS256");
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(email!)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!res.ok) throw new HttpError(502, "Kunne ikke logge ind hos Google. Kontrollér servicekontoens nøgle.");
  return ((await res.json()) as { access_token: string }).access_token;
}

async function google<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) } });
  if (res.status === 403 || res.status === 404) {
    throw new HttpError(400, `Regnearket kunne ikke åbnes. Del det med ${process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL} som redaktør, og kontrollér id'et.`);
  }
  if (!res.ok) throw new HttpError(502, `Google Sheets svarede med fejl (${res.status}).`);
  return (await res.json()) as T;
}

/** Normalise cell grids so what we wrote and what Google returns hash equally. */
export function normaliseGrid(grid: string[][]): string[][] {
  const rows = grid.map((r) => {
    const row = r.map((c) => String(c ?? ""));
    while (row.length && row[row.length - 1] === "") row.pop();
    return row;
  });
  while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
  return rows;
}

export function gridHash(grid: string[][]): string {
  return createHash("sha256").update(JSON.stringify(normaliseGrid(grid))).digest("hex");
}

const quoteSheet = (name: string) => `'${name.replace(/'/g, "''")}'`;

export async function sheetsStatus() {
  const sql = db();
  const settings = await getSettings(sql);
  const [last] = await sql<{ syncedAt: Date; rows: number; spreadsheetId: string; sheetName: string }[]>`
    select synced_at, rows, spreadsheet_id, sheet_name from sheets_sync_log order by synced_at desc limit 1`;
  return { ...sheetsConfigured(), spreadsheetId: settings.sheets.spreadsheetId, sheetName: settings.sheets.sheetName, last: last ?? null };
}

/**
 * Push published schedules for a period to the configured sheet.
 * If the sheet was edited since our last sync, nothing is written unless `force`.
 */
export async function syncToSheets(start: string, end: string, force: boolean) {
  const sql = db();
  const settings = await getSettings(sql);
  const { spreadsheetId, sheetName } = settings.sheets;
  if (!spreadsheetId) throw new HttpError(400, "Angiv et regneark-id under Indstillinger → Google Sheets.");
  const table = await exportTable(start, end, { onlyPublished: true });
  if (!table.rows.length) throw new HttpError(400, "Der er ingen offentliggjorte skemaer i perioden. Offentliggør skemaet først.");

  const token = await accessToken();
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const meta = await google<{ sheets: Array<{ properties: { title: string } }> }>(token, `${base}?fields=sheets.properties.title`);
  if (!meta.sheets.some((s) => s.properties.title === sheetName)) {
    await google(token, `${base}:batchUpdate`, { method: "POST", body: JSON.stringify({ requests: [{ addSheet: { properties: { title: sheetName } } }] }) });
  }
  const range = encodeURIComponent(`${quoteSheet(sheetName)}!A1:ZZ2000`);
  const current = await google<{ values?: string[][] }>(token, `${base}/values/${range}`);
  const currentGrid = normaliseGrid(current.values ?? []);

  const [last] = await sql<{ contentHash: string }[]>`
    select content_hash from sheets_sync_log where spreadsheet_id = ${spreadsheetId} and sheet_name = ${sheetName}
    order by synced_at desc limit 1`;
  const changedOutside = currentGrid.length > 0 && (!last || gridHash(currentGrid) !== last.contentHash);
  if (changedOutside && !force) {
    throw new HttpError(409, last
      ? "Arket er blevet ændret i Google Sheets siden sidste synkronisering. Bekræft for at overskrive arket."
      : "Arket indeholder allerede data, som ikke kommer fra AV Schedule. Bekræft for at overskrive arket.",
      { code: "SHEET_CHANGED", rows: currentGrid.length });
  }

  const grid = [[table.title], [table.period], [], table.columns, ...table.rows];
  await google(token, `${base}/values/${range}:clear`, { method: "POST", body: "{}" });
  await google(token, `${base}/values/${encodeURIComponent(`${quoteSheet(sheetName)}!A1`)}?valueInputOption=RAW`, {
    method: "PUT",
    body: JSON.stringify({ values: grid }),
  });
  await sql`insert into sheets_sync_log (spreadsheet_id, sheet_name, content_hash, rows)
    values (${spreadsheetId}, ${sheetName}, ${gridHash(grid)}, ${table.rows.length})`;
  return { rows: table.rows.length, overwrittenExternalChanges: changedOutside };
}
