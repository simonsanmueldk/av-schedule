/** Business rules around schedule lifecycle (draft / published). */

export type ScheduleStatus = "draft" | "published";

export class RuleError extends Error {
  constructor(
    message: string,
    readonly code: "PUBLISHED_CONFIRM_REQUIRED" | "INVALID",
  ) {
    super(message);
  }
}

/**
 * Regenerating meetings that belong to a published schedule is only allowed
 * with explicit confirmation.
 */
export function assertRegenerationAllowed(statuses: ScheduleStatus[], confirmed: boolean): void {
  if (statuses.includes("published") && !confirmed) {
    throw new RuleError(
      "Skemaet er offentliggjort. Bekræft, at du vil overskrive det offentliggjorte skema.",
      "PUBLISHED_CONFIRM_REQUIRED",
    );
  }
}

/** Assignments kept during regeneration: locked slots and every slot in locked meetings. */
export function fixedAssignmentsFor<T extends { meetingId: string; locked: boolean }>(
  assignments: T[],
  lockedMeetingIds: Set<string>,
): T[] {
  return assignments.filter((a) => a.locked || lockedMeetingIds.has(a.meetingId));
}
