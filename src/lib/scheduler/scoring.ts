import type { MeetingInfo, SchedulingContext } from "./context";
import type { ScheduleState } from "./state";

/** Penalty per unfilled slot – dominates every fairness term. */
export const UNASSIGNED_PENALTY = 10_000;

function meanOpportunities(ctx: SchedulingContext): number {
  let sum = 0;
  let n = 0;
  for (const v of ctx.opportunities.values()) {
    if (v > 0) {
      sum += v;
      n++;
    }
  }
  return n ? sum / n : 1;
}

const meanOppCache = new WeakMap<SchedulingContext, number>();
export function normaliser(ctx: SchedulingContext): number {
  let v = meanOppCache.get(ctx);
  if (v === undefined) {
    v = meanOpportunities(ctx);
    meanOppCache.set(ctx, v);
  }
  return v;
}

/** Workload adjusted for how often the person could have been used. */
export function adjustedLoad(ctx: SchedulingContext, state: ScheduleState, memberId: string, extra = 0): number {
  const opp = Math.max(1, ctx.opportunities.get(memberId) ?? 1);
  return ((state.totalFor(memberId) + extra) * normaliser(ctx)) / opp;
}

/**
 * Cost (lower is better) of putting `memberId` in `roleId` at `info`,
 * given the current state. `rolesHere` are other roles the person already
 * holds in this meeting.
 */
export function candidateCost(
  ctx: SchedulingContext,
  state: ScheduleState,
  info: MeetingInfo,
  roleId: string,
  memberId: string,
  rolesHere: number,
): number {
  const w = ctx.weights;
  let cost = 0;

  // Fairness relative to opportunities
  cost += w.fairness * adjustedLoad(ctx, state, memberId, 1);

  // Consecutive meetings
  const nb = state.neighbours(info, memberId);
  if (nb.before) cost += w.consecutive;
  if (nb.after) cost += w.consecutive;

  // Role rotation
  const total = state.totalFor(memberId);
  const sameRole = state.roleTotal(memberId, roleId);
  if (total > 0) cost += w.roleRotation * (sameRole / total);
  if (state.count.get(memberId) === undefined && ctx.histLastRole.get(memberId) === roleId) cost += w.roleRotation * 0.5;

  // Weekday balance
  const opp = ctx.opportunities.get(memberId) ?? 0;
  const dayOpp = ctx.dayOpportunities.get(memberId)?.get(info.weekday) ?? 0;
  if (opp > 0) {
    const expectedShare = dayOpp / opp;
    const actualShare = (state.dayTotal(memberId, info.weekday) + 1) / (total + 1);
    cost += w.weekdayBalance * Math.max(0, actualShare - expectedShare) * 2;
  }

  // Several roles in one meeting
  if (rolesHere > 0) cost += w.multiRole * rolesHere;

  return cost + (rolesHere === 0 ? priorityCost(ctx, memberId) : 0);
}

/** Nonnegative preference cost, so the solver's branch pruning remains valid. */
export function priorityCost(ctx: SchedulingContext, memberId: string): number {
  if (!ctx.members.some(m => m.priority && m.priority !== "normal")) return 0;
  const priority = ctx.memberById.get(memberId)?.priority ?? "normal";
  return priority === "high" ? 0 : priority === "low" ? 20000 : 10000;
}

/** Global objective for a full period (lower is better). */
export function objective(ctx: SchedulingContext, state: ScheduleState, unassigned: number): number {
  const w = ctx.weights;
  let score = unassigned * UNASSIGNED_PENALTY;

  const active = ctx.members.filter((m) => m.active && (ctx.opportunities.get(m.id) ?? 0) > 0);
  if (active.length) {
    const loads = active.map((m) => adjustedLoad(ctx, state, m.id));
    const mean = loads.reduce((a, b) => a + b, 0) / loads.length;
    score += w.fairness * loads.reduce((acc, l) => acc + (l - mean) ** 2, 0);
  }

  // consecutive pairs
  let consecutive = 0;
  for (const info of ctx.meetings) {
    const here = state.membersInMeeting(info.index);
    if (!here) continue;
    for (const m of here.keys()) {
      if (info.index === 0 ? ctx.lastHistoryMembers.has(m) : state.membersInMeeting(info.index - 1)?.has(m)) consecutive++;
    }
  }
  score += w.consecutive * consecutive;

  for (const m of active) {
    const total = state.totalFor(m.id);
    if (total === 0) continue;
    // role concentration
    let sq = 0;
    for (const roleId of m.qualifications) sq += state.roleTotal(m.id, roleId) ** 2;
    const nQual = Math.max(1, m.qualifications.length);
    score += w.roleRotation * (sq / total - total / nQual) * 0.5;
    // weekday balance
    const opp = ctx.opportunities.get(m.id) ?? 0;
    if (opp > 0) {
      for (const [wd, dOpp] of ctx.dayOpportunities.get(m.id) ?? []) {
        const expected = (total * dOpp) / opp;
        score += (w.weekdayBalance * (state.dayTotal(m.id, wd) - expected) ** 2) / total;
      }
    }
  }

  // multiple roles in a meeting
  let multi = 0;
  for (const mm of state.meetingMembers.values()) for (const roles of mm.values()) if (roles.length > 1) multi += roles.length - 1;
  score += w.multiRole * multi;

  if (ctx.members.some(m => m.priority && m.priority !== "normal")) {
    for (const members of state.meetingMembers.values())
      for (const memberId of members.keys()) score += priorityCost(ctx, memberId) - 10000;
  }
  return score;
}
