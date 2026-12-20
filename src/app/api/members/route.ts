import { api, body } from "@/lib/api";
import { memberSchema } from "@/lib/validation";
import { db } from "@/lib/db/client";
import { createMember, listMembers } from "@/lib/db/members";
import { roleNameMap } from "@/lib/db/roles";
import { addMonths, todayISO } from "@/lib/dates";
import type { MemberAssignmentRef, MemberWithActivity } from "@/lib/types";

export const GET = api(async () => {
  const sql = db();
  const today = todayISO();
  const from = addMonths(today, -6);
  const to = addMonths(today, 3);
  const [members, names, rows] = await Promise.all([
    listMembers(sql),
    roleNameMap(sql),
    sql<{ memberId: string; meetingId: string; date: string; roleId: string }[]>`
      select a.member_id, a.meeting_id, m.date, a.role_id from assignments a join meetings m on m.id = a.meeting_id
      where a.member_id is not null and m.status = 'scheduled' and m.date between ${from} and ${to}
      order by m.date`,
  ]);
  const totals = await sql<{ memberId: string; n: number }[]>`
    select a.member_id, count(*)::int as n from assignments a join meetings m on m.id = a.meeting_id
    where a.member_id is not null and m.status = 'scheduled' and m.date <= ${today} group by a.member_id`;
  const totalMap = new Map(totals.map((t) => [t.memberId, t.n]));
  return members.map<MemberWithActivity>((m) => {
    const mine = rows.filter((r) => r.memberId === m.id).map<MemberAssignmentRef & { date: string }>((r) => ({
      date: r.date,
      roleId: r.roleId,
      meetingId: r.meetingId,
      roleName: names.get(r.roleId)?.name ?? "Slettet rolle",
    }));
    return {
      ...m,
      upcoming: mine.filter((r) => r.date >= today).slice(0, 6),
      recent: mine.filter((r) => r.date < today).reverse().slice(0, 6),
      total: totalMap.get(m.id) ?? 0,
    };
  });
});

export const POST = api(async (req) => {
  const input = await body(req, memberSchema);
  const id = await db().begin((tx) => createMember(tx, input));
  return { id };
});
