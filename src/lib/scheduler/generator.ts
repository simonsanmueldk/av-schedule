import { addDays } from "../dates";
import { SchedulingContext, type MeetingInfo } from "./context";
import { candidateCost, objective } from "./scoring";
import { ScheduleState, slotKey } from "./state";
import type { SchedulerInput, SchedulerResult, SlotAssignment } from "./types";
import { validateAssignments } from "./validate";

interface Slot {
  roleId: string;
  slot: number;
  fixed: boolean;
  fixedMember: string | null;
}

const DEFAULT_TIME_LIMIT = 4000;
const MAX_RESTARTS = 8;
const NODE_LIMIT_PER_MEETING = 6000;
const CANDIDATES_PER_SLOT = 8;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Build the list of slots per meeting, including fixed (locked) ones. */
export function buildSlots(ctx: SchedulingContext, input: SchedulerInput): Map<string, Slot[]> {
  const fixed = new Map<string, string | null>();
  for (const f of input.fixed) fixed.set(`${f.meetingId}|${slotKey(f.roleId, f.slot)}`, f.memberId);
  const out = new Map<string, Slot[]>();
  for (const info of ctx.meetings) {
    const slots: Slot[] = [];
    const seen = new Set<string>();
    for (const [roleId, count] of info.required) {
      for (let s = 0; s < count; s++) {
        const k = `${info.meeting.id}|${slotKey(roleId, s)}`;
        seen.add(k);
        const isFixed = fixed.has(k);
        slots.push({ roleId, slot: s, fixed: isFixed, fixedMember: isFixed ? fixed.get(k)! : null });
      }
    }
    // Fixed assignments outside current requirements are preserved too.
    for (const f of input.fixed) {
      if (f.meetingId !== info.meeting.id) continue;
      const k = `${f.meetingId}|${slotKey(f.roleId, f.slot)}`;
      if (seen.has(k)) continue;
      slots.push({ roleId: f.roleId, slot: f.slot, fixed: true, fixedMember: f.memberId });
    }
    out.set(info.meeting.id, slots);
  }
  return out;
}

function rotateBlocked(ctx: SchedulingContext, state: ScheduleState, info: MeetingInfo, role: string, id: string) {
  return ctx.rotation.get(role) === "meeting" && [info.index - 1, info.index + 1].some(i =>
    ctx.meetings[i] && state.rolesInMeeting(ctx.meetings[i], id).includes(role));
}

function paired(ctx: SchedulingContext, info: MeetingInfo) {
  if (info.weekday !== 4 && info.weekday !== 0) return;
  const date = addDays(info.date, info.weekday === 4 ? 3 : -3);
  return ctx.meetings.find(m => m.date === date);
}

function weeklyCost(ctx: SchedulingContext, state: ScheduleState, info: MeetingInfo, s: Slot, id: string) {
  if (ctx.rotation.get(s.roleId) !== "weekly") return 0;
  const other = paired(ctx, info);
  if (!other || (other.required.get(s.roleId) ?? 0) <= s.slot) return 0;
  const picked = state.get(other.meeting.id, s.roleId, s.slot);
  if (picked) return picked === id ? 0 : 100000;
  const cap = ctx.memberById.get(id)?.maxPerMonth;
  if (cap && other.month === info.month && state.monthTotal(id, info.month) + 2 > cap) return 100000;
  return canPlace(ctx, state, other, id, s.roleId) ? 0 : 100000;
}

function rank(ctx: SchedulingContext, state: ScheduleState, missing: number) {
  let splits = 0;
  for (const m of ctx.meetings) {
    if (m.weekday !== 4) continue;
    const sun = paired(ctx, m);
    if (!sun) continue;
    for (const [role, count] of m.required) {
      if (ctx.rotation.get(role) !== "weekly") continue;
      for (let i = 0; i < count; i++) {
        const a = state.get(m.meeting.id, role, i);
        const b = state.get(sun.meeting.id, role, i);
        if (a && b && a !== b) splits++;
      }
    }
  }
  const slots = ctx.meetings.reduce((n, m) => n + [...m.required.values()].reduce((a, b) => a + b, 0), 0);
  const continuityWeight = Math.max(1e5, (slots + 1) * 40000);
  return missing * continuityWeight * (slots + 1) + splits * continuityWeight + objective(ctx, state, missing);
}

class MeetingSolver {
  private nodes = 0;
  private best: { unassigned: number; cost: number; picks: Array<string | null> } | null = null;
  private picks: Array<string | null> = [];
  private here = new Map<string, string[]>();
  private candLists: string[][] = [];
  private candSets: Set<string>[] = [];
  private costs: Map<string, number>[] = [];
  private open: Slot[] = [];

  constructor(
    private readonly ctx: SchedulingContext,
    private readonly state: ScheduleState,
    private readonly info: MeetingInfo,
    private readonly slots: Slot[],
    private readonly random: () => number,
    private readonly noise: number,
    private readonly deadline: number,
  ) {}

  /** Solve this meeting's open slots and commit the result to the state. */
  solve() {
    const { ctx, state, info } = this;
    this.here = new Map();
    for (const s of this.slots) {
      if (s.fixed && s.fixedMember) this.here.set(s.fixedMember, [...(this.here.get(s.fixedMember) ?? []), s.roleId]);
    }
    const open = this.slots.filter((s) => !s.fixed);
    // Candidates per open slot (static hard constraints + monthly cap)
    const prepared = open.map((s) => {
      const costs = new Map<string, number>();
      for (const m of ctx.members) {
        if (ctx.staticBlockers(m.id, s.roleId, info).length) continue;
        if (m.maxPerMonth && state.monthTotal(m.id, info.month) >= m.maxPerMonth) continue;
        if (rotateBlocked(ctx, state, info, s.roleId, m.id)) continue;
        const c = weeklyCost(ctx, state, info, s, m.id) + candidateCost(ctx, state, info, s.roleId, m.id, 0) + (this.noise ? this.random() * this.noise * ctx.weights.fairness : 0);
        costs.set(m.id, c);
      }
      const list = [...costs.keys()].sort((a, b) => costs.get(a)! - costs.get(b)!);
      return { s, costs, list };
    });
    // Most constrained slot first (fewest candidates), then display order
    prepared.sort(
      (a, b) =>
        a.list.length - b.list.length ||
        (ctx.roleOrder.get(a.s.roleId) ?? 0) - (ctx.roleOrder.get(b.s.roleId) ?? 0) ||
        a.s.slot - b.s.slot,
    );
    this.open = prepared.map((p) => p.s);
    this.costs = prepared.map((p) => p.costs);
    this.candSets = prepared.map((p) => new Set(p.list));
    this.candLists = prepared.map((p) => this.trimCandidates(p.list, p.s.roleId));
    this.picks = new Array(this.open.length).fill(null);
    this.best = null;
    this.nodes = 0;
    this.dfs(0, 0, 0);

    const best = this.best as { picks: Array<string | null> } | null;
    const picks = best?.picks ?? this.picks.map(() => null);
    this.open.forEach((s, i) => state.set(info, s.roleId, s.slot, picks[i]));
  }

  /**
   * Keep the best few candidates, but always keep spouses that some
   * restricted member might need, so partner dependencies stay solvable.
   */
  private trimCandidates(list: string[], roleId: string): string[] {
    if (list.length <= CANDIDATES_PER_SLOT) return list;
    const keep = list.slice(0, CANDIDATES_PER_SLOT);
    for (const m of list.slice(CANDIDATES_PER_SLOT)) {
      const rules = this.ctx.rulesBySpouse.get(m);
      if (rules?.some((r) => r.partnerRoleIds.includes(roleId))) keep.push(m);
    }
    return keep;
  }

  private canHold(memberId: string, roleId: string): boolean {
    const roles = this.here.get(memberId);
    if (!roles) return true;
    const m = this.ctx.memberById.get(memberId);
    if (m?.maxPerMonth && this.state.monthTotal(memberId, this.info.month) + roles.length >= m.maxPerMonth) return false;
    return roles.every((r) => this.ctx.isCompatible(r, roleId));
  }

  /** Could the spouse still end up in a partner role in this meeting? */
  private spousePossible(memberId: string, roleId: string, fromIndex: number): boolean {
    const rule = this.ctx.spouseRuleByMember.get(memberId);
    if (!rule || !rule.roleIds.includes(roleId)) return true;
    const spouseRoles = this.here.get(rule.spouseId) ?? [];
    if (spouseRoles.some((r) => rule.partnerRoleIds.includes(r))) return true;
    for (let j = fromIndex; j < this.open.length; j++) {
      if (!rule.partnerRoleIds.includes(this.open[j].roleId)) continue;
      if (!this.candSets[j].has(rule.spouseId)) continue;
      if (rule.spouseId === memberId) continue;
      if (!this.canHold(rule.spouseId, this.open[j].roleId)) continue;
      return true;
    }
    return false;
  }

  private spouseRulesSatisfied(): boolean {
    for (const [memberId, roles] of this.here) {
      const rule = this.ctx.spouseRuleByMember.get(memberId);
      if (!rule) continue;
      if (!roles.some((r) => rule.roleIds.includes(r))) continue;
      const spouseRoles = this.here.get(rule.spouseId) ?? [];
      if (!spouseRoles.some((r) => rule.partnerRoleIds.includes(r))) {
        // A locked violation cannot be repaired here; it is reported as a conflict.
        const lockedOnly = this.slots.some((s) => s.fixed && s.fixedMember === memberId && rule.roleIds.includes(s.roleId));
        const openRestricted = this.open.some((s, i) => this.picks[i] === memberId && rule.roleIds.includes(s.roleId));
        if (openRestricted || !lockedOnly) return false;
      }
    }
    return true;
  }

  private dfs(i: number, unassigned: number, cost: number) {
    if (this.best && (unassigned > this.best.unassigned || (unassigned === this.best.unassigned && cost >= this.best.cost))) return;
    if (++this.nodes > NODE_LIMIT_PER_MEETING && this.best) return;
    if ((this.nodes & 255) === 0 && Date.now() > this.deadline && this.best) return;

    if (i === this.open.length) {
      if (!this.spouseRulesSatisfied()) return;
      this.best = { unassigned, cost, picks: [...this.picks] };
      return;
    }
    const s = this.open[i];
    for (const m of this.candLists[i]) {
      if (!this.canHold(m, s.roleId)) continue;
      if (!this.spousePossible(m, s.roleId, i + 1)) continue;
      const rolesHere = this.here.get(m)?.length ?? 0;
      const c = this.costs[i].get(m)! + (rolesHere ? this.ctx.weights.multiRole * rolesHere * 2 : 0);
      this.picks[i] = m;
      this.here.set(m, [...(this.here.get(m) ?? []), s.roleId]);
      this.dfs(i + 1, unassigned, cost + c);
      const rest = this.here.get(m)!.slice(0, -1);
      if (rest.length) this.here.set(m, rest);
      else this.here.delete(m);
      this.picks[i] = null;
    }
    this.dfs(i + 1, unassigned + 1, cost);
  }
}

/**
 * Greedy repair: fill any slot left empty (e.g. due to search limits) with
 * a valid candidate – including pairing a restricted member with their spouse.
 */
function fillRemaining(ctx: SchedulingContext, state: ScheduleState, slotsByMeeting: Map<string, Slot[]>) {
  for (const info of ctx.meetings) {
    const slots = slotsByMeeting.get(info.meeting.id) ?? [];
    for (const s of slots) {
      if (s.fixed || state.get(info.meeting.id, s.roleId, s.slot)) continue;
      const candidates = ctx.members
        .filter((m) => canPlace(ctx, state, info, m.id, s.roleId))
        .map((m) => ({ id: m.id, c: weeklyCost(ctx, state, info, s, m.id) + candidateCost(ctx, state, info, s.roleId, m.id, state.rolesInMeeting(info, m.id).length) }))
        .sort((a, b) => a.c - b.c);
      for (const cand of candidates) {
        const rule = ctx.spouseRuleByMember.get(cand.id);
        if (rule && rule.roleIds.includes(s.roleId)) {
          const spouseRoles = state.rolesInMeeting(info, rule.spouseId);
          if (spouseRoles.some((r) => rule.partnerRoleIds.includes(r))) {
            state.set(info, s.roleId, s.slot, cand.id);
            break;
          }
          // try placing the spouse in an empty partner slot at the same time
          const partnerSlot = slots.find(
            (p) =>
              p !== s &&
              !p.fixed &&
              !state.get(info.meeting.id, p.roleId, p.slot) &&
              rule.partnerRoleIds.includes(p.roleId) &&
              canPlace(ctx, state, info, rule.spouseId, p.roleId),
          );
          if (!partnerSlot) continue;
          state.set(info, partnerSlot.roleId, partnerSlot.slot, rule.spouseId);
          if (canPlace(ctx, state, info, cand.id, s.roleId)) {
            state.set(info, s.roleId, s.slot, cand.id);
            break;
          }
          state.set(info, partnerSlot.roleId, partnerSlot.slot, null);
          continue;
        }
        state.set(info, s.roleId, s.slot, cand.id);
        break;
      }
    }
  }
}

/** Full hard-constraint check for placing a member given current state (spouse rule excluded). */
export function canPlace(ctx: SchedulingContext, state: ScheduleState, info: MeetingInfo, memberId: string, roleId: string): boolean {
  if (rotateBlocked(ctx, state, info, roleId, memberId) || ctx.staticBlockers(memberId, roleId, info).length) return false;
  const m = ctx.memberById.get(memberId)!;
  if (m.maxPerMonth && state.monthTotal(memberId, info.month) >= m.maxPerMonth) return false;
  return state.rolesInMeeting(info, memberId).every((r) => ctx.isCompatible(r, roleId));
}

function countUnassigned(ctx: SchedulingContext, state: ScheduleState, slotsByMeeting: Map<string, Slot[]>): number {
  let n = 0;
  for (const info of ctx.meetings) {
    for (const s of slotsByMeeting.get(info.meeting.id) ?? []) {
      if (!state.get(info.meeting.id, s.roleId, s.slot)) n++;
    }
  }
  return n;
}

/** Explain in Danish why a slot could not be filled. */
export function explainUnassigned(ctx: SchedulingContext, state: ScheduleState, info: MeetingInfo, roleId: string): string {
  if (ctx.rotation.get(roleId) === "meeting" && ctx.members.some(m => rotateBlocked(ctx, state, info, roleId, m.id))) return "Rollen kræver en anden person end ved nabomøderne. Tjek fravær og kvalifikationer.";
  const qualified = ctx.members.filter((m) => m.active && ctx.isQualified(m.id, roleId));
  if (qualified.length === 0) return "Ingen aktive personer er kvalificerede til rollen.";
  const available = qualified.filter((m) => ctx.staticBlockers(m.id, roleId, info).length === 0);
  if (available.length === 0) return "Ingen kvalificerede personer er tilgængelige.";
  const underCap = available.filter((m) => !m.maxPerMonth || state.monthTotal(m.id, info.month) < m.maxPerMonth);
  if (underCap.length === 0) return "Alle tilgængelige personer har nået deres maksimum for måneden.";
  const free = underCap.filter((m) => state.rolesInMeeting(info, m.id).every((r) => ctx.isCompatible(r, roleId)));
  if (free.length === 0) return "Alle kvalificerede personer har allerede en anden opgave.";
  const blockedBySpouse = free.every((m) => {
    const rule = ctx.spouseRuleByMember.get(m.id);
    return rule && rule.roleIds.includes(roleId);
  });
  if (blockedBySpouse) return "Den påkrævede ægtefælle er ikke tilgængelig.";
  return "Ingen gyldig tildeling blev fundet inden for tidsgrænsen.";
}

export function generateSchedule(input: SchedulerInput): SchedulerResult {
  const started = Date.now();
  const timeLimit = input.timeLimitMs ?? DEFAULT_TIME_LIMIT;
  const deadline = started + timeLimit;
  const ctx = new SchedulingContext(input);
  const slotsByMeeting = buildSlots(ctx, input);

  const base = new ScheduleState(ctx);
  for (const info of ctx.meetings) {
    for (const s of slotsByMeeting.get(info.meeting.id) ?? []) {
      if (s.fixed) base.set(info, s.roleId, s.slot, s.fixedMember);
    }
  }

  let best: { state: ScheduleState; score: number; unassigned: number } | null = null;
  let iterations = 0;
  let timedOut = false;
  const seed = input.seed ?? 1;

  for (let restart = 0; restart < MAX_RESTARTS; restart++) {
    if (restart > 0 && Date.now() > started + timeLimit * 0.6) {
      timedOut = Date.now() > deadline;
      break;
    }
    const random = rng(seed + restart * 7919);
    const noise = restart === 0 ? 0 : 0.15 + 0.1 * restart;
    const state = base.clone();

    // 1) Construct chronologically
    for (const info of ctx.meetings) {
      new MeetingSolver(ctx, state, info, slotsByMeeting.get(info.meeting.id) ?? [], random, noise, deadline).solve();
      iterations++;
    }
    fillRemaining(ctx, state, slotsByMeeting);

    // 2) Local improvement: re-solve each meeting with full knowledge of its neighbours
    let score = rank(ctx, state, countUnassigned(ctx, state, slotsByMeeting));
    for (let pass = 0; pass < 4; pass++) {
      let improved = false;
      const order = ctx.meetings.map((m) => m.index).sort(() => random() - 0.5);
      for (const idx of order) {
        if (Date.now() > deadline) {
          timedOut = true;
          break;
        }
        const info = ctx.meetings[idx];
        const slots = slotsByMeeting.get(info.meeting.id) ?? [];
        const snapshot = slots.filter((s) => !s.fixed).map((s) => ({ s, m: state.get(info.meeting.id, s.roleId, s.slot) ?? null }));
        for (const { s } of snapshot) state.set(info, s.roleId, s.slot, null);
        new MeetingSolver(ctx, state, info, slots, random, 0, deadline).solve();
        iterations++;
        const next = rank(ctx, state, countUnassigned(ctx, state, slotsByMeeting));
        if (next < score - 1e-9) {
          score = next;
          improved = true;
        } else {
          for (const { s } of snapshot) state.set(info, s.roleId, s.slot, null);
          for (const { s, m } of snapshot) state.set(info, s.roleId, s.slot, m);
        }
      }
      if (!improved || timedOut) break;
    }

    const unassigned = countUnassigned(ctx, state, slotsByMeeting);
    if (!best || score < best.score) best = { state, score, unassigned };
    if (timedOut) break;
    if (best.unassigned === 0 && ctx.meetings.length <= 1) break;
  }

  const finalState = best!.state;
  const assignments: SlotAssignment[] = [];
  for (const info of ctx.meetings) {
    for (const s of slotsByMeeting.get(info.meeting.id) ?? []) {
      const memberId = finalState.get(info.meeting.id, s.roleId, s.slot) ?? null;
      assignments.push({
        meetingId: info.meeting.id,
        roleId: s.roleId,
        slot: s.slot,
        memberId,
        fixed: s.fixed,
        reason: memberId || s.fixed ? undefined : explainUnassigned(ctx, finalState, info, s.roleId),
      });
    }
  }

  return {
    assignments,
    unassigned: best!.unassigned,
    score: Math.round(best!.score * 100) / 100,
    iterations,
    elapsedMs: Date.now() - started,
    timedOut,
    conflicts: validateAssignments(ctx, assignments),
  };
}
