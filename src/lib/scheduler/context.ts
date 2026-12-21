import { diffDays, monthKey, weekdayOf, WEEKDAYS_DA, type ISODate } from "../dates";
import type {
  SAbsence,
  SchedulerInput,
  SMeeting,
  SMember,
  SpouseRule,
  Weights,
} from "./types";
import { DEFAULT_WEIGHTS } from "./types";

export function isAbsenceOn(a: SAbsence, date: ISODate): boolean {
  if (a.kind === "single") return a.startDate === date;
  if (a.kind === "range") return date >= a.startDate && date <= (a.endDate ?? a.startDate);
  // recurring
  if (date < a.startDate) return false;
  if (a.endDate && date > a.endDate) return false;
  if (a.weekday == null || weekdayOf(date) !== a.weekday) return false;
  const interval = Math.max(1, a.intervalWeeks ?? 1);
  if (interval === 1) return true;
  // first occurrence on/after start
  const shift = (a.weekday - weekdayOf(a.startDate) + 7) % 7;
  const weeks = Math.round((diffDays(a.startDate, date) - shift) / 7);
  return weeks % interval === 0;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export interface MeetingInfo {
  meeting: SMeeting;
  index: number;
  date: ISODate;
  weekday: number;
  month: string;
  required: Map<string, number>;
}

/**
 * Pre-computed, read-only view of all scheduling input. Hard-constraint
 * checks live here so the generator, validator and replacement explainer
 * share exactly the same rules.
 */
export class SchedulingContext {
  readonly members: SMember[];
  readonly memberById = new Map<string, SMember>();
  readonly roleName = new Map<string, string>();
  readonly roleOrder = new Map<string, number>();
  readonly weights: Weights;
  readonly meetings: MeetingInfo[];
  readonly meetingById = new Map<string, MeetingInfo>();
  private readonly qual = new Map<string, Set<string>>();
  private readonly compat = new Set<string>();
  private readonly absencesByMember = new Map<string, SAbsence[]>();
  private readonly availCache = new Map<string, SAbsence | null>();
  readonly spouseRuleByMember = new Map<string, SpouseRule>();
  /** spouseId -> rules where they are the required spouse */
  readonly rulesBySpouse = new Map<string, SpouseRule[]>();

  /** Historical assignment counts within the configured window. */
  readonly histCount = new Map<string, number>();
  readonly histRoleCount = new Map<string, Map<string, number>>();
  readonly histDayCount = new Map<string, Map<number, number>>();
  readonly histMonthCount = new Map<string, Map<string, number>>();
  readonly histLastRole = new Map<string, string>();
  /** Members assigned in the last historical meeting before the period. */
  readonly lastHistoryMembers = new Set<string>();
  /** Opportunities = meetings where a person was available and qualified for a needed role. */
  readonly opportunities = new Map<string, number>();
  readonly dayOpportunities = new Map<string, Map<number, number>>();

  readonly rotation = new Map<string, string>();
  constructor(input: SchedulerInput) {
    this.weights = { ...DEFAULT_WEIGHTS, ...(input.weights ?? {}) };
    this.members = input.members;
    for (const m of input.members) {
      this.memberById.set(m.id, m);
      this.qual.set(m.id, new Set(m.qualifications));
    }
    for (const r of input.roles) {
      if (r.rotation) this.rotation.set(r.id, r.rotation);
      this.roleName.set(r.id, r.name);
      this.roleOrder.set(r.id, r.sortOrder);
    }
    for (const [a, b] of input.compatibility) if (a !== b) this.compat.add(pairKey(a, b));
    for (const a of input.absences) {
      const list = this.absencesByMember.get(a.memberId) ?? [];
      list.push(a);
      this.absencesByMember.set(a.memberId, list);
    }
    for (const rule of input.spouseRules) {
      if (!rule.enabled || rule.roleIds.length === 0) continue;
      this.spouseRuleByMember.set(rule.memberId, rule);
      const l = this.rulesBySpouse.get(rule.spouseId) ?? [];
      l.push(rule);
      this.rulesBySpouse.set(rule.spouseId, l);
    }

    const sorted = [...input.meetings].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1));
    this.meetings = sorted.map((meeting, index) => {
      const required = new Map<string, number>();
      for (const r of meeting.requirements) if (r.count > 0) required.set(r.roleId, r.count);
      const info: MeetingInfo = {
        meeting,
        index,
        date: meeting.date,
        weekday: weekdayOf(meeting.date),
        month: monthKey(meeting.date),
        required,
      };
      this.meetingById.set(meeting.id, info);
      return info;
    });

    // History
    let lastHistDate: string | null = null;
    const firstDate = this.meetings[0]?.date;
    const histSorted = [...input.history].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const h of histSorted) {
      if (firstDate && h.date >= firstDate) continue;
      this.histCount.set(h.memberId, (this.histCount.get(h.memberId) ?? 0) + 1);
      bump2(this.histRoleCount, h.memberId, h.roleId);
      bump2(this.histDayCount, h.memberId, weekdayOf(h.date));
      bump2(this.histMonthCount, h.memberId, monthKey(h.date));
      this.histLastRole.set(h.memberId, h.roleId);
      if (!lastHistDate || h.date > lastHistDate) lastHistDate = h.date;
    }
    if (lastHistDate) {
      for (const h of histSorted) if (h.date === lastHistDate) this.lastHistoryMembers.add(h.memberId);
    }

    // Opportunities across history window + period
    const oppMeetings: Array<{ date: ISODate; roleIds: string[] }> = [
      ...input.historyMeetings.filter((m) => !firstDate || m.date < firstDate),
      ...this.meetings.map((m) => ({ date: m.date, roleIds: [...m.required.keys()] })),
    ];
    for (const member of input.members) {
      if (!member.active) continue;
      let total = 0;
      const perDay = new Map<number, number>();
      for (const om of oppMeetings) {
        if (!this.isAvailable(member.id, om.date)) continue;
        if (member.allowedWeekdays && !member.allowedWeekdays.includes(weekdayOf(om.date))) continue;
        if (!om.roleIds.some((r) => this.isQualified(member.id, r))) continue;
        total++;
        const wd = weekdayOf(om.date);
        perDay.set(wd, (perDay.get(wd) ?? 0) + 1);
      }
      this.opportunities.set(member.id, total);
      this.dayOpportunities.set(member.id, perDay);
    }
  }

  isQualified(memberId: string, roleId: string): boolean {
    return this.qual.get(memberId)?.has(roleId) ?? false;
  }

  isCompatible(roleA: string, roleB: string): boolean {
    if (roleA === roleB) return false;
    return this.compat.has(pairKey(roleA, roleB));
  }

  /** Returns the absence that blocks the date, or null when available. */
  absenceOn(memberId: string, date: ISODate): SAbsence | null {
    const key = memberId + "@" + date;
    const cached = this.availCache.get(key);
    if (cached !== undefined) return cached;
    const hit = (this.absencesByMember.get(memberId) ?? []).find((a) => isAbsenceOn(a, date)) ?? null;
    this.availCache.set(key, hit);
    return hit;
  }

  isAvailable(memberId: string, date: ISODate): boolean {
    return this.absenceOn(memberId, date) === null;
  }

  roleLabel(roleId: string): string {
    return this.roleName.get(roleId) ?? "Ukendt rolle";
  }

  memberName(memberId: string): string {
    return this.memberById.get(memberId)?.name ?? "Ukendt person";
  }

  /**
   * Static (meeting-independent of other assignments) hard constraints.
   * Returns a list of Danish reasons; empty = OK.
   */
  staticBlockers(memberId: string, roleId: string, info: MeetingInfo): string[] {
    const reasons: string[] = [];
    const m = this.memberById.get(memberId);
    if (!m) return ["Personen findes ikke længere."];
    if (!m.active) reasons.push("Personen er inaktiv.");
    if (!this.isQualified(memberId, roleId)) reasons.push(`Ikke kvalificeret til ${this.roleLabel(roleId)}.`);
    const abs = this.absenceOn(memberId, info.date);
    if (abs) reasons.push(abs.reason ? `Fravær: ${abs.reason}.` : "Registreret fravær på datoen.");
    if (m.allowedWeekdays && m.allowedWeekdays.length > 0 && !m.allowedWeekdays.includes(info.weekday)) {
      reasons.push(`Kan ikke planlægges om ${WEEKDAYS_DA[info.weekday].toLowerCase()}en.`);
    }
    return reasons;
  }
}

function bump2<K>(map: Map<string, Map<K, number>>, a: string, b: K) {
  let inner = map.get(a);
  if (!inner) {
    inner = new Map();
    map.set(a, inner);
  }
  inner.set(b, (inner.get(b) ?? 0) + 1);
}
