import type { Assignment, ConflictDTO, Meeting, Role, ScheduleView } from "@/lib/types";

export const slotKey = (meetingId: string, roleId: string, slot: number) => `${meetingId}|${roleId}|${slot}`;

export interface SlotRef {
  meeting: Meeting;
  role: Role;
  slot: number;
}

export class ViewIndex {
  readonly assignments = new Map<string, Assignment>();
  readonly memberName = new Map<string, string>();
  readonly roleById = new Map<string, Role>();
  private readonly conflictsBySlot = new Map<string, ConflictDTO[]>();
  private readonly conflictsByMeeting = new Map<string, ConflictDTO[]>();
  readonly columns: Role[];

  constructor(readonly view: ScheduleView) {
    for (const a of view.assignments) this.assignments.set(slotKey(a.meetingId, a.roleId, a.slot), a);
    for (const m of view.members) this.memberName.set(m.id, m.name);
    for (const r of view.roles) this.roleById.set(r.id, r);
    for (const c of view.conflicts) {
      this.conflictsByMeeting.set(c.meetingId, [...(this.conflictsByMeeting.get(c.meetingId) ?? []), c]);
      if (c.roleId != null && c.slot != null) {
        const k = slotKey(c.meetingId, c.roleId, c.slot);
        this.conflictsBySlot.set(k, [...(this.conflictsBySlot.get(k) ?? []), c]);
      }
    }
    const used = new Set<string>();
    for (const m of view.meetings) for (const r of m.requirements) used.add(r.roleId);
    for (const a of view.assignments) if (a.memberId) used.add(a.roleId);
    this.columns = view.roles.filter((r) => r.active || used.has(r.id)).sort((a, b) => a.sortOrder - b.sortOrder);
  }

  required(meeting: Meeting, roleId: string): number {
    return meeting.requirements.find((r) => r.roleId === roleId)?.count ?? 0;
  }

  /** Slots to render: required ones plus any extra filled slot (shown as conflict). */
  slotsFor(meeting: Meeting, roleId: string): number[] {
    const n = this.required(meeting, roleId);
    const extra = this.view.assignments.filter((a) => a.meetingId === meeting.id && a.roleId === roleId && a.slot >= n && a.memberId).map((a) => a.slot);
    return [...Array.from({ length: n }, (_, i) => i), ...extra];
  }

  get(meetingId: string, roleId: string, slot: number) {
    return this.assignments.get(slotKey(meetingId, roleId, slot));
  }

  slotConflicts(meetingId: string, roleId: string, slot: number): ConflictDTO[] {
    const direct = this.conflictsBySlot.get(slotKey(meetingId, roleId, slot)) ?? [];
    const a = this.get(meetingId, roleId, slot);
    const meetingWide = a?.memberId ? (this.conflictsByMeeting.get(meetingId) ?? []).filter((c) => c.roleId == null && c.memberId === a.memberId) : [];
    return [...direct, ...meetingWide];
  }

  meetingConflicts(meetingId: string) {
    return this.conflictsByMeeting.get(meetingId) ?? [];
  }

  name(memberId: string | null | undefined) {
    return memberId ? this.memberName.get(memberId) ?? "Ukendt" : null;
  }
}
