import "server-only";
import type { Tx } from "./client";
import type { Absence, AbsenceKind } from "../types";

export async function listAbsences(sql: Tx, range?: { start: string; end: string }): Promise<Absence[]> {
  const rows = await sql<Absence[]>`
    select a.id, a.member_id, m.name as member_name, a.kind, a.start_date, a.end_date, a.weekday, a.interval_weeks, a.reason
    from absences a join team_members m on m.id = a.member_id
    where m.deleted_at is null
      ${range
        ? sql`and a.start_date <= ${range.end} and (
              (a.kind = 'single' and a.start_date >= ${range.start})
              or (a.kind = 'range' and a.end_date >= ${range.start})
              or (a.kind = 'recurring' and (a.end_date is null or a.end_date >= ${range.start})))`
        : sql``}
    order by a.start_date, m.name`;
  return rows.map((r) => ({ ...r, weekday: r.weekday == null ? null : Number(r.weekday) }));
}

export interface AbsenceInput {
  memberId: string;
  kind: AbsenceKind;
  startDate: string;
  endDate?: string | null;
  weekday?: number | null;
  intervalWeeks?: number | null;
  reason?: string | null;
}

function normalise(input: AbsenceInput) {
  return {
    memberId: input.memberId,
    kind: input.kind,
    startDate: input.startDate,
    endDate: input.kind === "single" ? null : input.endDate ?? null,
    weekday: input.kind === "recurring" ? input.weekday ?? null : null,
    intervalWeeks: input.kind === "recurring" ? input.intervalWeeks ?? 1 : null,
    reason: input.reason?.trim() || null,
  };
}

export async function createAbsence(sql: Tx, input: AbsenceInput): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into absences ${sql(normalise(input))} returning id`;
  return row.id;
}

export async function updateAbsence(sql: Tx, id: string, input: AbsenceInput): Promise<boolean> {
  const v = normalise(input);
  const res = await sql`update absences set ${sql(v)} where id = ${id}`;
  return res.count > 0;
}

export async function deleteAbsence(sql: Tx, id: string): Promise<boolean> {
  const res = await sql`delete from absences where id = ${id}`;
  return res.count > 0;
}
