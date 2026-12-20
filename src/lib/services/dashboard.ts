import "server-only";
import { db } from "../db/client";
import { listRoles } from "../db/roles";
import { listMembers } from "../db/members";
import { listAbsences } from "../db/absences";
import { ensureMeetings, listMeetings } from "../db/meetings";
import { listAssignments, listSchedules } from "../db/assignments";
import { addDays, todayISO } from "../dates";
import { conflictsFor } from "./scheduling";

export async function dashboard() {
  const sql = db();
  const today = todayISO();
  const horizon = addDays(today, 60);
  await ensureMeetings(sql, today, horizon, today);
  const [roles, members, absences, meetings, assignments, schedules, conflicts, counts] = await Promise.all([
    listRoles(sql),
    listMembers(sql),
    listAbsences(sql, { start: today, end: addDays(today, 30) }),
    listRoles(sql).then((r) => listMeetings(sql, today, horizon, r)),
    listAssignments(sql, today, horizon),
    listSchedules(sql, { start: today, end: horizon }),
    conflictsFor(sql, today, horizon),
    sql<{ weekdayRoles: number; anyAssignments: boolean; quals: number }[]>`
      select (select count(*)::int from role_weekdays) as weekday_roles,
             exists(select 1 from assignments) as any_assignments,
             (select count(*)::int from member_qualifications q join team_members m on m.id = q.member_id where m.deleted_at is null) as quals`,
  ]);
  const memberName = new Map(members.map((m) => [m.id, m.name]));
  const byMeeting = new Map<string, typeof assignments>();
  for (const a of assignments) byMeeting.set(a.meetingId, [...(byMeeting.get(a.meetingId) ?? []), a]);

  const upcomingMeetings = meetings.slice(0, 6).map((m) => {
    const list = byMeeting.get(m.id) ?? [];
    const total = m.requirements.reduce((s, r) => s + r.count, 0);
    const filled = list.filter((a) => a.memberId && m.requirements.some((r) => r.roleId === a.roleId && a.slot < r.count)).length;
    return {
      id: m.id,
      date: m.date,
      startTime: m.startTime,
      kind: m.kind,
      title: m.title,
      total,
      filled,
      planned: list.length > 0,
      roles: m.requirements.map((r) => ({
        roleId: r.roleId,
        names: Array.from({ length: r.count }, (_, s) => {
          const a = list.find((x) => x.roleId === r.roleId && x.slot === s);
          return a?.memberId ? memberName.get(a.memberId) ?? "Ukendt" : null;
        }),
      })),
    };
  });

  const upcomingAssignments = assignments
    .filter((a) => a.memberId)
    .map((a) => {
      const m = meetings.find((x) => x.id === a.meetingId)!;
      return { date: m?.date, meetingId: a.meetingId, roleId: a.roleId, memberId: a.memberId!, name: memberName.get(a.memberId!) ?? "Ukendt" };
    })
    .filter((a) => a.date && a.date <= addDays(today, 14))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name, "da")));

  let unassigned = 0;
  let unplanned = 0;
  for (const m of meetings) {
    const list = byMeeting.get(m.id) ?? [];
    if (!list.length) {
      unplanned++;
      continue;
    }
    for (const r of m.requirements)
      for (let s = 0; s < r.count; s++) if (!list.find((a) => a.roleId === r.roleId && a.slot === s && a.memberId)) unassigned++;
  }
  const lastPlanned = meetings.filter((m) => (byMeeting.get(m.id) ?? []).length).at(-1)?.date ?? null;

  return {
    today,
    setup: {
      roles: roles.length > 0,
      members: members.length > 0,
      qualifications: counts[0].quals > 0,
      meetingDays: counts[0].weekdayRoles > 0,
      schedule: counts[0].anyAssignments,
    },
    roles: roles.map((r) => ({ id: r.id, name: r.name, color: r.color })),
    activeMembers: members.filter((m) => m.active).length,
    inactiveMembers: members.filter((m) => !m.active).length,
    upcomingMeetings,
    upcomingAssignments: upcomingAssignments.slice(0, 30),
    upcomingAbsences: absences.slice(0, 8),
    unassigned,
    unplannedMeetings: unplanned,
    conflicts: conflicts.slice(0, 6),
    conflictCount: conflicts.length,
    schedules,
    lastPlanned,
  };
}
