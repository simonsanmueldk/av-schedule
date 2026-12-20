import "server-only";
import type { Tx } from "./client";
import { eachDay, weekdayOf } from "../dates";
import type { Meeting, MeetingDay, Requirement, Role } from "../types";

export async function getMeetingDays(sql: Tx): Promise<MeetingDay[]> {
  const rows = await sql<{ weekday: number; active: boolean; startTime: string }[]>`
    select weekday, active, start_time from meeting_days order by weekday`;
  return rows.map((r) => ({ weekday: Number(r.weekday), active: r.active, startTime: r.startTime.slice(0, 5) }));
}

export async function setMeetingDays(sql: Tx, days: MeetingDay[]) {
  for (const d of days) {
    await sql`insert into meeting_days (weekday, active, start_time) values (${d.weekday}, ${d.active}, ${d.startTime})
      on conflict (weekday) do update set active = excluded.active, start_time = excluded.start_time`;
  }
  await sql`delete from meeting_days where weekday <> all(${days.map((d) => d.weekday)}::smallint[])`;
}

/**
 * Materialise regular meetings from the recurring rule for a period, and drop
 * untouched future regular meetings on weekdays that are no longer active.
 */
export async function ensureMeetings(sql: Tx, start: string, end: string, today: string) {
  const days = await getMeetingDays(sql);
  const active = new Map(days.filter((d) => d.active).map((d) => [d.weekday, d.startTime]));
  const rows = eachDay(start, end)
    .filter((d) => active.has(weekdayOf(d)))
    .map((d) => ({ date: d, originDate: d, startTime: active.get(weekdayOf(d))!, kind: "regular" }));
  if (rows.length) {
    await sql`insert into meetings ${sql(rows, "date", "originDate", "startTime", "kind")}
      on conflict (origin_date) where kind = 'regular' do nothing`;
  }
  const activeDays = [...active.keys()];
  await sql`
    delete from meetings m
    where m.kind = 'regular' and m.date between ${start} and ${end} and m.date >= ${today}
      and m.date = m.origin_date and not m.locked and m.status = 'scheduled'
      and extract(dow from m.date)::int <> all(${activeDays.length ? activeDays : [-1]}::int[])
      and not exists (select 1 from assignments a where a.meeting_id = m.id and (a.member_id is not null or a.locked))
      and not exists (select 1 from meeting_role_overrides o where o.meeting_id = m.id)`;
}

interface MeetingRow {
  id: string;
  date: string;
  startTime: string;
  kind: "regular" | "extra";
  originDate: string | null;
  status: "scheduled" | "cancelled";
  title: string | null;
  note: string | null;
  locked: boolean;
  scheduleId: string | null;
  // postgres.camel also camel-cases keys inside JSON values
  overrides: Array<{ roleId: string; requiredCount: number }> | null;
}

/** Required roles for a meeting from role config + per-meeting overrides. */
export function requirementsFor(meeting: Pick<Meeting, "date" | "kind" | "overrides">, roles: Role[]): Requirement[] {
  const wd = weekdayOf(meeting.date);
  const override = new Map(meeting.overrides.map((o) => [o.roleId, o.count]));
  const out: Requirement[] = [];
  for (const r of roles) {
    if (override.has(r.id)) {
      const c = override.get(r.id)!;
      if (c > 0) out.push({ roleId: r.id, count: c });
      continue;
    }
    if (!r.active) continue;
    // Extraordinary meetings need every active role unless overridden per meeting.
    const needed = meeting.kind === "extra" || r.weekdays.includes(wd);
    if (needed) out.push({ roleId: r.id, count: r.requiredCount });
  }
  return out;
}

export async function listMeetings(
  sql: Tx,
  start: string,
  end: string,
  roles: Role[],
  opts: { includeCancelled?: boolean } = {},
): Promise<Meeting[]> {
  const rows = await sql<MeetingRow[]>`
    select m.id, m.date, m.start_time, m.kind, m.origin_date, m.status, m.title, m.note, m.locked, m.schedule_id,
      (select json_agg(json_build_object('role_id', o.role_id, 'required_count', o.required_count))
         from meeting_role_overrides o where o.meeting_id = m.id) as overrides
    from meetings m
    where m.date between ${start} and ${end}
      ${opts.includeCancelled ? sql`` : sql`and m.status = 'scheduled'`}
    order by m.date, m.start_time`;
  return rows.map((r) => {
    const overrides = (r.overrides ?? []).map((o) => ({ roleId: o.roleId, count: o.requiredCount }));
    const m: Meeting = {
      id: r.id,
      date: r.date,
      startTime: r.startTime.slice(0, 5),
      kind: r.kind,
      originDate: r.originDate,
      status: r.status,
      title: r.title,
      note: r.note,
      locked: r.locked,
      scheduleId: r.scheduleId,
      overrides,
      requirements: [],
    };
    m.requirements = r.status === "cancelled" ? [] : requirementsFor(m, roles);
    return m;
  });
}

export async function getMeeting(sql: Tx, id: string) {
  const [row] = await sql<{ id: string; date: string; kind: string; status: string; scheduleId: string | null; locked: boolean }[]>`
    select id, date, kind, status, schedule_id, locked from meetings where id = ${id}`;
  return row ?? null;
}

export async function createExtraMeeting(sql: Tx, input: { date: string; startTime: string; title?: string | null; note?: string | null }) {
  const [row] = await sql<{ id: string }[]>`
    insert into meetings (date, start_time, kind, title, note)
    values (${input.date}, ${input.startTime}, 'extra', ${input.title ?? null}, ${input.note ?? null}) returning id`;
  return row.id;
}

export interface MeetingPatch {
  date?: string;
  startTime?: string;
  status?: "scheduled" | "cancelled";
  title?: string | null;
  note?: string | null;
  locked?: boolean;
  overrides?: Requirement[] | null;
}

export async function updateMeeting(sql: Tx, id: string, patch: MeetingPatch): Promise<boolean> {
  const fields: Record<string, unknown> = {};
  if (patch.date !== undefined) fields.date = patch.date;
  if (patch.startTime !== undefined) fields.startTime = patch.startTime;
  if (patch.status !== undefined) fields.status = patch.status;
  if (patch.title !== undefined) fields.title = patch.title;
  if (patch.note !== undefined) fields.note = patch.note;
  if (patch.locked !== undefined) fields.locked = patch.locked;
  if (Object.keys(fields).length) {
    const res = await sql`update meetings set ${sql(fields)} where id = ${id}`;
    if (!res.count) return false;
  }
  if (patch.overrides !== undefined) {
    await sql`delete from meeting_role_overrides where meeting_id = ${id}`;
    if (patch.overrides && patch.overrides.length) {
      await sql`insert into meeting_role_overrides ${sql(patch.overrides.map((o) => ({ meetingId: id, roleId: o.roleId, requiredCount: o.count })))}`;
    }
  }
  if (patch.status === "cancelled") {
    // Free unlocked assignments of a cancelled meeting
    await sql`delete from assignments where meeting_id = ${id} and not locked`;
  }
  return true;
}

export async function deleteExtraMeeting(sql: Tx, id: string): Promise<"deleted" | "not_extra" | "missing"> {
  const m = await getMeeting(sql, id);
  if (!m) return "missing";
  if (m.kind !== "extra") return "not_extra";
  await sql`delete from meetings where id = ${id}`;
  return "deleted";
}
