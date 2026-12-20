import type { MeetingInfo, SchedulingContext } from "./context";

export const slotKey = (roleId: string, slot: number) => `${roleId}#${slot}`;

/** Mutable bookkeeping of period assignments used for scoring. */
export class ScheduleState {
  /** meetingId -> slotKey -> memberId */
  readonly slots = new Map<string, Map<string, string | null>>();
  /** meeting index -> member -> roles held */
  readonly meetingMembers = new Map<number, Map<string, string[]>>();
  readonly count = new Map<string, number>();
  readonly roleCount = new Map<string, Map<string, number>>();
  readonly dayCount = new Map<string, Map<number, number>>();
  readonly monthCount = new Map<string, Map<string, number>>();

  constructor(private readonly ctx: SchedulingContext) {}

  clone(): ScheduleState {
    const s = new ScheduleState(this.ctx);
    for (const [k, v] of this.slots) s.slots.set(k, new Map(v));
    for (const [k, v] of this.meetingMembers) {
      const inner = new Map<string, string[]>();
      for (const [m, roles] of v) inner.set(m, [...roles]);
      s.meetingMembers.set(k, inner);
    }
    for (const [k, v] of this.count) s.count.set(k, v);
    for (const [src, dst] of [
      [this.roleCount, s.roleCount],
      [this.dayCount, s.dayCount],
      [this.monthCount, s.monthCount],
    ] as Array<[Map<string, Map<unknown, number>>, Map<string, Map<unknown, number>>]>) {
      for (const [k, v] of src) dst.set(k, new Map(v));
    }
    return s;
  }

  get(meetingId: string, roleId: string, slot: number): string | null | undefined {
    return this.slots.get(meetingId)?.get(slotKey(roleId, slot));
  }

  rolesInMeeting(info: MeetingInfo, memberId: string): string[] {
    return this.meetingMembers.get(info.index)?.get(memberId) ?? [];
  }

  membersInMeeting(index: number): Map<string, string[]> | undefined {
    return this.meetingMembers.get(index);
  }

  set(info: MeetingInfo, roleId: string, slot: number, memberId: string | null) {
    const prev = this.get(info.meeting.id, roleId, slot);
    if (prev) this.unbook(info, roleId, prev);
    let m = this.slots.get(info.meeting.id);
    if (!m) {
      m = new Map();
      this.slots.set(info.meeting.id, m);
    }
    m.set(slotKey(roleId, slot), memberId);
    if (memberId) this.book(info, roleId, memberId);
  }

  private book(info: MeetingInfo, roleId: string, memberId: string) {
    let mm = this.meetingMembers.get(info.index);
    if (!mm) {
      mm = new Map();
      this.meetingMembers.set(info.index, mm);
    }
    mm.set(memberId, [...(mm.get(memberId) ?? []), roleId]);
    this.count.set(memberId, (this.count.get(memberId) ?? 0) + 1);
    inc(this.roleCount, memberId, roleId, 1);
    inc(this.dayCount, memberId, info.weekday, 1);
    inc(this.monthCount, memberId, info.month, 1);
  }

  private unbook(info: MeetingInfo, roleId: string, memberId: string) {
    const mm = this.meetingMembers.get(info.index);
    const roles = mm?.get(memberId);
    if (mm && roles) {
      const idx = roles.indexOf(roleId);
      if (idx >= 0) roles.splice(idx, 1);
      if (roles.length === 0) mm.delete(memberId);
    }
    this.count.set(memberId, (this.count.get(memberId) ?? 0) - 1);
    inc(this.roleCount, memberId, roleId, -1);
    inc(this.dayCount, memberId, info.weekday, -1);
    inc(this.monthCount, memberId, info.month, -1);
  }

  totalFor(memberId: string): number {
    return (this.ctx.histCount.get(memberId) ?? 0) + (this.count.get(memberId) ?? 0);
  }

  monthTotal(memberId: string, month: string): number {
    return (this.ctx.histMonthCount.get(memberId)?.get(month) ?? 0) + (this.monthCount.get(memberId)?.get(month) ?? 0);
  }

  roleTotal(memberId: string, roleId: string): number {
    return (this.ctx.histRoleCount.get(memberId)?.get(roleId) ?? 0) + (this.roleCount.get(memberId)?.get(roleId) ?? 0);
  }

  dayTotal(memberId: string, weekday: number): number {
    return (this.ctx.histDayCount.get(memberId)?.get(weekday) ?? 0) + (this.dayCount.get(memberId)?.get(weekday) ?? 0);
  }

  /** Is the member assigned in the meeting before or after? */
  neighbours(info: MeetingInfo, memberId: string): { before: boolean; after: boolean } {
    const before =
      info.index === 0
        ? this.ctx.lastHistoryMembers.has(memberId)
        : this.meetingMembers.get(info.index - 1)?.has(memberId) ?? false;
    const after = this.meetingMembers.get(info.index + 1)?.has(memberId) ?? false;
    return { before, after };
  }
}

function inc<K>(map: Map<string, Map<K, number>>, a: string, b: K, by: number) {
  let inner = map.get(a);
  if (!inner) {
    inner = new Map();
    map.set(a, inner);
  }
  inner.set(b, (inner.get(b) ?? 0) + by);
}
