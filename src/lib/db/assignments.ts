import "server-only";
import type { Tx } from "./client";
import type { Assignment, Schedule } from "../types";

export async function listAssignments(sql: Tx, start: string, end: string, opts: { includeCancelled?: boolean } = {}): Promise<Assignment[]> {
  return sql<Assignment[]>`
    select a.id, a.meeting_id, a.role_id, a.slot, a.member_id, a.locked, a.source, a.reason
    from assignments a join meetings m on m.id = a.meeting_id
    where m.date between ${start} and ${end}
      ${opts.includeCancelled ? sql`` : sql`and m.status = 'scheduled'`}
    order by m.date, a.role_id, a.slot`;
}

export async function historyAssignments(sql: Tx, start: string, end: string) {
  return sql<{ meetingId: string; date: string; roleId: string; memberId: string }[]>`
    select a.meeting_id, m.date, a.role_id, a.member_id
    from assignments a join meetings m on m.id = a.meeting_id
    where m.status = 'scheduled' and a.member_id is not null and m.date >= ${start} and m.date < ${end}
    order by m.date`;
}

export async function historyMeetings(sql: Tx, start: string, end: string) {
  const rows = await sql<{ id: string; date: string; roleIds: string[] }[]>`
    select m.id, m.date, coalesce(array_agg(distinct a.role_id), '{}') as role_ids
    from meetings m join assignments a on a.meeting_id = m.id
    where m.status = 'scheduled' and m.date >= ${start} and m.date < ${end}
    group by m.id, m.date order by m.date`;
  return rows;
}

export async function upsertAssignment(
  sql: Tx,
  a: { meetingId: string; roleId: string; slot: number; memberId: string | null; source: Assignment["source"]; reason?: string | null; locked?: boolean },
) {
  await sql`
    insert into assignments (meeting_id, role_id, slot, member_id, source, reason, locked)
    values (${a.meetingId}, ${a.roleId}, ${a.slot}, ${a.memberId}, ${a.source}, ${a.reason ?? null}, ${a.locked ?? false})
    on conflict (meeting_id, role_id, slot) do update
      set member_id = excluded.member_id, source = excluded.source, reason = excluded.reason,
          locked = ${a.locked === undefined ? sql`assignments.locked` : sql`excluded.locked`}, updated_at = now()`;
}

export async function setAssignmentLock(sql: Tx, a: { meetingId: string; roleId: string; slot: number; locked: boolean }) {
  await sql`
    insert into assignments (meeting_id, role_id, slot, member_id, source, locked)
    values (${a.meetingId}, ${a.roleId}, ${a.slot}, null, 'manual', ${a.locked})
    on conflict (meeting_id, role_id, slot) do update set locked = excluded.locked, updated_at = now()`;
}

export async function listSchedules(sql: Tx, range?: { start: string; end: string }): Promise<Schedule[]> {
  return sql<Schedule[]>`
    select id, name, start_date, end_date, status, published_at from schedules
    where ${range ? sql`start_date <= ${range.end} and end_date >= ${range.start}` : sql`true`}
    order by start_date desc`;
}
