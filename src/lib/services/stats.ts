import "server-only";
import { db } from "../db/client";
import { listRoles, roleNameMap } from "../db/roles";
import { listMembers } from "../db/members";
import { todayISO, weekdayOf } from "../dates";
import { SchedulingContext } from "../scheduler";
import { loadSchedulingInput } from "./scheduling";

export interface StatsFilter {
  start: string;
  end: string;
  memberId?: string;
  roleId?: string;
  weekday?: number;
}

export interface PersonStats {
  memberId: string;
  name: string;
  active: boolean;
  total: number;
  byRole: Record<string, number>;
  byWeekday: Record<number, number>;
  lastDate: string | null;
  nextDate: string | null;
  maxConsecutive: number;
  opportunities: number;
  load: number;
}

export async function statistics(f: StatsFilter) {
  const sql = db();
  const today = todayISO();
  const [roles, names, members, loaded] = await Promise.all([
    listRoles(sql),
    roleNameMap(sql),
    listMembers(sql, { includeDeleted: true }),
    loadSchedulingInput(sql, f.start, f.end),
  ]);
  const meetings = loaded.meetings.filter((m) => f.weekday === undefined || weekdayOf(m.date) === f.weekday);
  const meetingIds = new Set(meetings.map((m) => m.id));
  const meetingDate = new Map(meetings.map((m) => [m.id, m.date]));
  const order = new Map(meetings.map((m, i) => [m.id, i]));
  const assignments = loaded.assignments.filter((a) => meetingIds.has(a.meetingId) && (!f.roleId || a.roleId === f.roleId));
  const filled = assignments.filter((a) => a.memberId && (!f.memberId || a.memberId === f.memberId));

  // Opportunities over the selected period (no history) for workload ratio
  const ctx = new SchedulingContext({ ...loaded.input, history: [], historyMeetings: [], meetings: loaded.input.meetings.filter((m) => meetingIds.has(m.id)) });

  const people = new Map<string, PersonStats>();
  const memberById = new Map(members.map((m) => [m.id, m]));
  const ensure = (id: string) => {
    let p = people.get(id);
    if (!p) {
      const m = memberById.get(id);
      p = {
        memberId: id,
        name: m?.name ?? "Ukendt",
        active: !!m?.active,
        total: 0,
        byRole: {},
        byWeekday: {},
        lastDate: null,
        nextDate: null,
        maxConsecutive: 0,
        opportunities: ctx.opportunities.get(id) ?? 0,
        load: 0,
      };
      people.set(id, p);
    }
    return p;
  };
  for (const m of members) if (m.active && (!f.memberId || m.id === f.memberId)) ensure(m.id);

  const perMemberIdx = new Map<string, number[]>();
  for (const a of filled) {
    const p = ensure(a.memberId!);
    const date = meetingDate.get(a.meetingId)!;
    p.total++;
    p.byRole[a.roleId] = (p.byRole[a.roleId] ?? 0) + 1;
    const wd = weekdayOf(date);
    p.byWeekday[wd] = (p.byWeekday[wd] ?? 0) + 1;
    if (date <= today && (!p.lastDate || date > p.lastDate)) p.lastDate = date;
    if (date > today && (!p.nextDate || date < p.nextDate)) p.nextDate = date;
    perMemberIdx.set(p.memberId, [...(perMemberIdx.get(p.memberId) ?? []), order.get(a.meetingId)!]);
  }
  for (const [id, idx] of perMemberIdx) {
    const sorted = [...new Set(idx)].sort((a, b) => a - b);
    let best = sorted.length ? 1 : 0;
    let run = 1;
    for (let i = 1; i < sorted.length; i++) {
      run = sorted[i] === sorted[i - 1] + 1 ? run + 1 : 1;
      best = Math.max(best, run);
    }
    people.get(id)!.maxConsecutive = best;
  }
  for (const p of people.values()) p.load = p.opportunities ? Math.round((p.total / p.opportunities) * 100) / 100 : 0;

  const roleIds = new Set<string>([...roles.map((r) => r.id), ...assignments.map((a) => a.roleId)]);
  const perRole = [...roleIds]
    .filter((id) => !f.roleId || id === f.roleId)
    .map((id) => {
      const role = roles.find((r) => r.id === id);
      const n = names.get(id);
      const list = assignments.filter((a) => a.roleId === id);
      return {
        roleId: id,
        name: role?.name ?? (n ? `${n.name} (arkiveret)` : "Slettet rolle"),
        color: role?.color ?? n?.color ?? "#9CA3AF",
        total: list.filter((a) => a.memberId && (!f.memberId || a.memberId === f.memberId)).length,
        unassigned: list.filter((a) => !a.memberId).length,
      };
    })
    .filter((r) => r.total > 0 || r.unassigned > 0 || roles.some((x) => x.id === r.roleId && x.active));

  const perWeekday = new Map<number, number>();
  for (const a of filled) {
    const wd = weekdayOf(meetingDate.get(a.meetingId)!);
    perWeekday.set(wd, (perWeekday.get(wd) ?? 0) + 1);
  }

  const unassigned = assignments
    .filter((a) => !a.memberId)
    .map((a) => ({ date: meetingDate.get(a.meetingId)!, roleId: a.roleId, reason: a.reason }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  const history = filled
    .map((a) => ({ date: meetingDate.get(a.meetingId)!, memberId: a.memberId!, roleId: a.roleId, name: memberById.get(a.memberId!)?.name ?? "Ukendt" }))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 200);

  return {
    filter: f,
    totals: {
      meetings: meetings.length,
      slots: assignments.length,
      assigned: assignments.filter((a) => a.memberId).length,
      unassigned: unassigned.length,
    },
    people: [...people.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "da")),
    perRole,
    perWeekday: [...perWeekday.entries()].map(([weekday, total]) => ({ weekday, total })).sort((a, b) => a.weekday - b.weekday),
    unassigned: unassigned.slice(0, 100),
    history,
  };
}
