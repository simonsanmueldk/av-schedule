import { SchedulingContext } from "./context";
import { candidateCost } from "./scoring";
import { ScheduleState } from "./state";
import type { CandidateInfo, SchedulerInput, SlotAssignment } from "./types";

/**
 * List every team member for a given slot: eligible people first (best
 * fit first), then everyone else with the Danish reasons they cannot be used.
 */
export function explainCandidates(
  input: SchedulerInput,
  current: Array<Pick<SlotAssignment, "meetingId" | "roleId" | "slot" | "memberId">>,
  target: { meetingId: string; roleId: string; slot: number },
): CandidateInfo[] {
  const ctx = new SchedulingContext(input);
  const info = ctx.meetingById.get(target.meetingId);
  if (!info) return [];
  const state = new ScheduleState(ctx);
  let currentHolder: string | null = null;
  for (const a of current) {
    const mi = ctx.meetingById.get(a.meetingId);
    if (!mi) continue;
    if (a.meetingId === target.meetingId && a.roleId === target.roleId && a.slot === target.slot) {
      currentHolder = a.memberId;
      continue;
    }
    state.set(mi, a.roleId, a.slot, a.memberId);
  }

  // Members whose own spouse restriction depends on the current holder in this role.
  const dependants: string[] = [];
  if (currentHolder) {
    for (const rule of ctx.rulesBySpouse.get(currentHolder) ?? []) {
      if (!rule.partnerRoleIds.includes(target.roleId)) continue;
      const roles = state.rolesInMeeting(info, rule.memberId);
      const needs = roles.some((r) => rule.roleIds.includes(r));
      const spouseElsewhere = state.rolesInMeeting(info, currentHolder).some((r) => rule.partnerRoleIds.includes(r));
      if (needs && !spouseElsewhere) dependants.push(rule.memberId);
    }
  }

  const out: CandidateInfo[] = ctx.members.map((m) => {
    const reasons = ctx.staticBlockers(m.id, target.roleId, info);
    const warnings: string[] = [];
    if (m.maxPerMonth && state.monthTotal(m.id, info.month) >= m.maxPerMonth) {
      reasons.push(`Har nået maksimum på ${m.maxPerMonth} opgaver i måneden.`);
    }
    const held = state.rolesInMeeting(info, m.id);
    if (held.includes(target.roleId)) reasons.push(`Har allerede ${ctx.roleLabel(target.roleId)} på dette møde.`);
    else {
      const incompatible = held.filter((r) => !ctx.isCompatible(r, target.roleId));
      if (incompatible.length) reasons.push(`Har allerede ${incompatible.map((r) => ctx.roleLabel(r)).join(", ")} på dette møde.`);
      else if (held.length) warnings.push(`Har også ${held.map((r) => ctx.roleLabel(r)).join(", ")} på dette møde.`);
    }
    const rule = ctx.spouseRuleByMember.get(m.id);
    if (rule && rule.roleIds.includes(target.roleId)) {
      const spouseRoles = state.rolesInMeeting(info, rule.spouseId);
      if (!spouseRoles.some((r) => rule.partnerRoleIds.includes(r))) {
        reasons.push(
          `Kræver at ${ctx.memberName(rule.spouseId)} har ${rule.partnerRoleIds.map((r) => ctx.roleLabel(r)).join(" eller ")} på samme møde.`,
        );
      }
    }
    if (dependants.length && m.id !== currentHolder) {
      reasons.push(`${dependants.map((d) => ctx.memberName(d)).join(", ")} er afhængig af, at ${ctx.memberName(currentHolder!)} bliver på denne rolle.`);
    }
    const nb = state.neighbours(info, m.id);
    if (nb.before) warnings.push("Var også på forrige møde.");
    if (nb.after) warnings.push("Er også på næste møde.");
    const score = reasons.length ? Infinity : candidateCost(ctx, state, info, target.roleId, m.id, held.length);
    return { memberId: m.id, name: m.name, eligible: reasons.length === 0, reasons, warnings, score };
  });

  return out.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (a.eligible) return a.score - b.score;
    return a.name.localeCompare(b.name, "da");
  }).map((c) => ({ ...c, score: Number.isFinite(c.score) ? Math.round(c.score * 100) / 100 : -1 }));
}
