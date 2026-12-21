/** DTOs shared between API routes and the UI. */
import type { Weights } from "./scheduler/types";

export type Gender = "bror" | "soster";

export interface Role {
  id: string;
  name: string;
  description: string | null;
  color: string;
  sortOrder: number;
  rotation?: "weekly" | "meeting";
  requiredCount: number;
  active: boolean;
  weekdays: number[];
  compatibleWith: string[];
  partners: string[];
  qualifiedCount: number;
}

export interface SpouseRuleDTO {
  spouseId: string;
  enabled: boolean;
  roleIds: string[];
  partnerRoleIds: string[];
}

export interface Member {
  id: string;
  name: string;
  gender: Gender;
  active: boolean;
  notes: string | null;
  maxPerMonth: number | null;
  allowedWeekdays: number[] | null;
  qualifications: string[];
  priority?: "low" | "normal" | "high";
  spouseRule: SpouseRuleDTO | null;
}

export interface MemberAssignmentRef {
  date: string;
  roleId: string;
  roleName: string;
  meetingId: string;
}

export interface MemberWithActivity extends Member {
  upcoming: MemberAssignmentRef[];
  recent: MemberAssignmentRef[];
  total: number;
}

export type AbsenceKind = "single" | "range" | "recurring";

export interface Absence {
  id: string;
  memberId: string;
  memberName: string;
  kind: AbsenceKind;
  startDate: string;
  endDate: string | null;
  weekday: number | null;
  intervalWeeks: number | null;
  reason: string | null;
}

export interface MeetingDay {
  weekday: number;
  active: boolean;
  startTime: string;
}

export interface Requirement {
  roleId: string;
  count: number;
}

export interface Meeting {
  id: string;
  date: string;
  startTime: string;
  kind: "regular" | "extra";
  originDate: string | null;
  status: "scheduled" | "cancelled";
  title: string | null;
  note: string | null;
  locked: boolean;
  scheduleId: string | null;
  overrides: Requirement[];
  requirements: Requirement[];
}

export interface Assignment {
  id: string;
  meetingId: string;
  roleId: string;
  slot: number;
  memberId: string | null;
  locked: boolean;
  source: "auto" | "manual" | "duplicate";
  reason: string | null;
}

export interface Schedule {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: "draft" | "published";
  publishedAt: string | null;
}

export interface ConflictDTO {
  type: string;
  meetingId: string;
  roleId?: string;
  slot?: number;
  memberId?: string;
  message: string;
}

export interface ScheduleView {
  range: { start: string; end: string };
  roles: Role[];
  members: Pick<Member, "id" | "name" | "active">[];
  meetings: Meeting[];
  assignments: Assignment[];
  schedules: Schedule[];
  conflicts: ConflictDTO[];
}

export interface SchedulingSettings {
  weights: Weights;
  historyMonths: number;
  timeLimitMs: number;
}

export interface Settings {
  scheduling: SchedulingSettings;
  appearance: { theme: "system" | "light" | "dark" };
  sheets: { spreadsheetId: string; sheetName: string };
  export: { title: string; csvSeparator: ";" | ","; includeTime: boolean; pdfOrientation: "landscape" | "portrait" };
}
