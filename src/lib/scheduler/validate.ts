import type { SchedulingContext } from "./context";
import type { Conflict } from "./types";

interface AssignmentLike {
  meetingId: string;
  roleId: string;
  slot: number;
  memberId: string | null;
}

/**
 * Validate assignments against every hard constraint and return conflicts
 * (in Danish). Used after generation and for every manual change.
 */
export function validateAssignments(ctx: SchedulingContext, assignments: AssignmentLike[]): Conflict[] {
  const conflicts: Conflict[] = [];
  const byMeeting = new Map<string, AssignmentLike[]>();
  for (const a of assignments) {
    const l = byMeeting.get(a.meetingId) ?? [];
    l.push(a);
    byMeeting.set(a.meetingId, l);
  }
  const monthTotals = new Map<string, number>();

  for (const [meetingId, list] of byMeeting) {
    const info = ctx.meetingById.get(meetingId);
    if (!info) continue;
    const holders = new Map<string, string[]>();
    for (const a of list) {
      // History of archived roles is not validated against today's rules.
      if (!ctx.roleName.has(a.roleId)) continue;
      const required = info.required.get(a.roleId) ?? 0;
      if (a.memberId && a.slot >= required) {
        conflicts.push({
          type: "capacity",
          meetingId,
          roleId: a.roleId,
          slot: a.slot,
          memberId: a.memberId,
          message: required === 0
            ? `${ctx.roleLabel(a.roleId)} er ikke påkrævet på dette møde.`
            : `${ctx.roleLabel(a.roleId)} kræver kun ${required} ${required === 1 ? "person" : "personer"}.`,
        });
      }
      if (!a.memberId) continue;
      holders.set(a.memberId, [...(holders.get(a.memberId) ?? []), a.roleId]);
      const member = ctx.memberById.get(a.memberId);
      const name = ctx.memberName(a.memberId);
      if (!member) continue;
      if (!member.active) conflicts.push({ type: "inactive", meetingId, roleId: a.roleId, slot: a.slot, memberId: a.memberId, message: `${name} er inaktiv.` });
      if (!ctx.isQualified(a.memberId, a.roleId))
        conflicts.push({ type: "unqualified", meetingId, roleId: a.roleId, slot: a.slot, memberId: a.memberId, message: `${name} er ikke kvalificeret til ${ctx.roleLabel(a.roleId)}.` });
      const abs = ctx.absenceOn(a.memberId, info.date);
      if (abs)
        conflicts.push({ type: "unavailable", meetingId, roleId: a.roleId, slot: a.slot, memberId: a.memberId, message: `${name} har fravær${abs.reason ? ` (${abs.reason})` : ""}.` });
      if (member.allowedWeekdays && member.allowedWeekdays.length && !member.allowedWeekdays.includes(info.weekday))
        conflicts.push({ type: "weekday", meetingId, roleId: a.roleId, slot: a.slot, memberId: a.memberId, message: `${name} kan ikke planlægges på denne ugedag.` });
      if (member.maxPerMonth) {
        const key = `${a.memberId}|${info.month}`;
        const n = (monthTotals.get(key) ?? ctx.histMonthCount.get(a.memberId)?.get(info.month) ?? 0) + 1;
        monthTotals.set(key, n);
        if (n > member.maxPerMonth)
          conflicts.push({ type: "monthly_max", meetingId, roleId: a.roleId, slot: a.slot, memberId: a.memberId, message: `${name} overskrider maksimum på ${member.maxPerMonth} opgaver om måneden.` });
      }
    }
    for (const [memberId, roles] of holders) {
      if (roles.length < 2) continue;
      let ok = true;
      for (let i = 0; i < roles.length && ok; i++)
        for (let j = i + 1; j < roles.length && ok; j++) if (!ctx.isCompatible(roles[i], roles[j])) ok = false;
      if (!ok)
        conflicts.push({
          type: "double_booking",
          meetingId,
          memberId,
          message: `${ctx.memberName(memberId)} har flere roller, der ikke kan kombineres (${roles.map((r) => ctx.roleLabel(r)).join(", ")}).`,
        });
    }
    for (const [memberId, roles] of holders) {
      const rule = ctx.spouseRuleByMember.get(memberId);
      if (!rule) continue;
      const restricted = roles.filter((r) => rule.roleIds.includes(r));
      if (!restricted.length) continue;
      const spouseRoles = holders.get(rule.spouseId) ?? [];
      if (!spouseRoles.some((r) => rule.partnerRoleIds.includes(r))) {
        for (const roleId of restricted) {
          const slot = list.find((a) => a.memberId === memberId && a.roleId === roleId)?.slot;
          conflicts.push({
            type: "spouse",
            meetingId,
            roleId,
            slot,
            memberId,
            message: `${ctx.memberName(memberId)} må kun have ${ctx.roleLabel(roleId)}, når ${ctx.memberName(rule.spouseId)} har ${rule.partnerRoleIds.map((r) => ctx.roleLabel(r)).join(" eller ")}.`,
          });
        }
      }
    }
  }
  return conflicts;
}
