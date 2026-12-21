import type { ISODate } from "../dates";

export interface SRole {
  id: string;
  name: string;
  rotation?: "weekly" | "meeting";
  sortOrder: number;
}

export interface SMember {
  id: string;
  name: string;
  active: boolean;
  qualifications: string[];
  priority?: "low" | "normal" | "high";
  /** Hard cap on assignments per calendar month (null = no cap). */
  maxPerMonth?: number | null;
  /** Only these weekdays may be scheduled (null = all). */
  allowedWeekdays?: number[] | null;
}

export type AbsenceKind = "single" | "range" | "recurring";

export interface SAbsence {
  memberId: string;
  kind: AbsenceKind;
  startDate: ISODate;
  endDate?: ISODate | null;
  weekday?: number | null;
  intervalWeeks?: number | null;
  reason?: string | null;
}

/**
 * Directional spouse restriction: when `memberId` is assigned to one of
 * `roleIds`, `spouseId` must hold one of `partnerRoleIds` in the same meeting.
 */
export interface SpouseRule {
  memberId: string;
  spouseId: string;
  enabled: boolean;
  roleIds: string[];
  partnerRoleIds: string[];
}

export interface RoleRequirement {
  roleId: string;
  count: number;
}

export interface SMeeting {
  id: string;
  date: ISODate;
  requirements: RoleRequirement[];
}

/** An assignment that must be kept as is (locked slot or locked meeting). */
export interface FixedAssignment {
  meetingId: string;
  roleId: string;
  slot: number;
  memberId: string | null;
}

export interface HistoryAssignment {
  meetingId: string;
  date: ISODate;
  roleId: string;
  memberId: string;
}

export interface HistoryMeeting {
  id: string;
  date: ISODate;
  roleIds: string[];
}

export interface Weights {
  /** Balance workload relative to each person's opportunities. */
  fairness: number;
  /** Avoid back-to-back meetings. */
  consecutive: number;
  /** Rotate between roles. */
  roleRotation: number;
  /** Balance weekdays (e.g. Thursday vs Sunday). */
  weekdayBalance: number;
  /** Avoid giving one person several (compatible) roles in a meeting. */
  multiRole: number;
}

export const DEFAULT_WEIGHTS: Weights = {
  fairness: 10,
  consecutive: 4,
  roleRotation: 3,
  weekdayBalance: 2,
  multiRole: 3,
};

export interface SchedulerInput {
  meetings: SMeeting[];
  members: SMember[];
  roles: SRole[];
  /** Pairs of role ids that one person may hold in the same meeting. */
  compatibility: Array<[string, string]>;
  absences: SAbsence[];
  spouseRules: SpouseRule[];
  fixed: FixedAssignment[];
  history: HistoryAssignment[];
  historyMeetings: HistoryMeeting[];
  weights?: Partial<Weights>;
  timeLimitMs?: number;
  seed?: number;
}

export interface SlotAssignment {
  meetingId: string;
  roleId: string;
  slot: number;
  memberId: string | null;
  fixed: boolean;
  reason?: string;
}

export type ConflictType =
  | "inactive"
  | "unqualified"
  | "unavailable"
  | "weekday"
  | "monthly_max"
  | "double_booking"
  | "spouse"
  | "capacity";

export interface Conflict {
  type: ConflictType;
  meetingId: string;
  roleId?: string;
  slot?: number;
  memberId?: string;
  message: string;
}

export interface SchedulerResult {
  assignments: SlotAssignment[];
  unassigned: number;
  score: number;
  iterations: number;
  elapsedMs: number;
  timedOut: boolean;
  conflicts: Conflict[];
}

export interface CandidateInfo {
  memberId: string;
  name: string;
  eligible: boolean;
  reasons: string[];
  warnings: string[];
  score: number;
}
