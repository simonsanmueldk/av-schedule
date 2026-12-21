import "server-only";
import { db, type Tx } from "../db/client";
import { listRoles, roleNameMap } from "../db/roles";
import { listMembers } from "../db/members";
import { listAbsences } from "../db/absences";
import { ensureMeetings, getMeeting, listMeetings } from "../db/meetings";
import { historyAssignments, historyMeetings, listAssignments, listSchedules, upsertAssignment } from "../db/assignments";
import { getSettings } from "../db/settings";
import { addDays, addMonths, endOfMonth, formatDateDa, monthLabelDa, startOfMonth, todayISO, weekdayOf } from "../dates";
import {
  explainCandidates,
  generateSchedule,
  SchedulingContext,
  validateAssignments,
  type Conflict,
  type SchedulerInput,
} from "../scheduler";
import { assertRegenerationAllowed, fixedAssignmentsFor, type ScheduleStatus } from "../schedule-rules";
import type { Assignment, Meeting, Role, ScheduleView } from "../types";
import { HttpError } from "../api";

interface Loaded {
  roles: Role[];
  meetings: Meeting[];
  input: SchedulerInput;
  assignments: Assignment[];
}

/** Load everything the scheduler needs for a period. */
export async function loadSchedulingInput(sql: Tx, start: string, end: string): Promise<Loaded> {
  const [roles, members, absences, settings] = await Promise.all([listRoles(sql), listMembers(sql), listAbsences(sql), getSettings(sql)]);
  const meetings = await listMeetings(sql, start, end, roles);
  const histStart = addMonths(start, -settings.scheduling.historyMonths);
  const [history, histMeetings, assignments] = await Promise.all([
    historyAssignments(sql, histStart, start),
    historyMeetings(sql, histStart, start),
    listAssignments(sql, start, end),
  ]);
  const compat: Array<[string, string]> = [];
  for (const r of roles) for (const o of r.compatibleWith) if (r.id < o) compat.push([r.id, o]);
  const input: SchedulerInput = {
    roles: roles.map((r) => ({ id: r.id, name: r.name, rotation: r.rotation, sortOrder: r.sortOrder })),
    members: members.map((m) => ({
      id: m.id,
      name: m.name,
      active: m.active,
      qualifications: m.qualifications,
      priority: m.priority,
      maxPerMonth: m.maxPerMonth,
      allowedWeekdays: m.allowedWeekdays,
    })),
    meetings: meetings.map((m) => ({ id: m.id, date: m.date, requirements: m.requirements })),
    compatibility: compat,
    absences: absences.map((a) => ({ ...a })),
    spouseRules: members
      .filter((m) => m.spouseRule)
      .map((m) => ({ memberId: m.id, ...m.spouseRule! })),
    fixed: [],
    history,
    historyMeetings: histMeetings,
    weights: settings.scheduling.weights,
    timeLimitMs: settings.scheduling.timeLimitMs,
  };
  return { roles, meetings, input, assignments };
}

/** Conflicts for a period; monthly limits are evaluated over whole months. */
export async function conflictsFor(sql: Tx, start: string, end: string): Promise<Conflict[]> {
  const ms = startOfMonth(start);
  const me = endOfMonth(end);
  const { input, assignments } = await loadSchedulingInput(sql, ms, me);
  const ctx = new SchedulingContext(input);
  return validateAssignments(ctx, assignments).filter((c) => {
    const info = ctx.meetingById.get(c.meetingId);
    return info && info.date >= start && info.date <= end;
  });
}

export async function scheduleView(start: string, end: string): Promise<ScheduleView> {
  const sql = db();
  await ensureMeetings(sql, start, end, todayISO());
  const [roles, names, members] = await Promise.all([listRoles(sql), roleNameMap(sql), listMembers(sql, { includeDeleted: true })]);
  const [meetings, assignments, schedules, conflicts] = await Promise.all([
    listMeetings(sql, start, end, roles, { includeCancelled: true }),
    listAssignments(sql, start, end),
    listSchedules(sql, { start, end }),
    conflictsFor(sql, start, end),
  ]);
  // Archived roles that still appear in this period's history
  const known = new Set(roles.map((r) => r.id));
  const extra: Role[] = [];
  for (const a of assignments) {
    if (known.has(a.roleId)) continue;
    const n = names.get(a.roleId);
    known.add(a.roleId);
    extra.push({
      id: a.roleId,
      name: n ? `${n.name} (arkiveret)` : "Slettet rolle",
      description: null,
      color: n?.color ?? "#9CA3AF",
      sortOrder: 999,
      requiredCount: 1,
      active: false,
      weekdays: [],
      compatibleWith: [],
      partners: [],
      qualifiedCount: 0,
    });
  }
  return {
    range: { start, end },
    roles: [...roles, ...extra],
    members: members.map((m) => ({ id: m.id, name: m.name, active: m.active })),
    meetings,
    assignments,
    schedules,
    conflicts,
  };
}

function scheduleName(start: string, end: string) {
  if (startOfMonth(start) === start && endOfMonth(start) === end) return `Skema ${monthLabelDa(start)}`;
  return `Skema ${formatDateDa(start, { year: start.slice(0, 4) !== end.slice(0, 4) })} – ${formatDateDa(end)}`;
}

async function attachToSchedule(tx: Tx, start: string, end: string, meetingIds: string[]): Promise<string> {
  const [existing] = await tx<{ id: string }[]>`select id from schedules where start_date = ${start} and end_date = ${end}`;
  const id =
    existing?.id ??
    (await tx<{ id: string }[]>`insert into schedules (name, start_date, end_date) values (${scheduleName(start, end)}, ${start}, ${end}) returning id`)[0].id;
  if (meetingIds.length) await tx`update meetings set schedule_id = ${id} where id = any(${meetingIds}::uuid[])`;
  await tx`delete from schedules s where not exists (select 1 from meetings m where m.schedule_id = s.id)`;
  return id;
}

async function statusesFor(tx: Tx, meetingIds: string[]): Promise<ScheduleStatus[]> {
  if (!meetingIds.length) return [];
  const rows = await tx<{ status: ScheduleStatus }[]>`
    select distinct s.status from meetings m join schedules s on s.id = m.schedule_id where m.id = any(${meetingIds}::uuid[])`;
  return rows.map((r) => r.status);
}

export interface GenerateOptions {
  start: string;
  end: string;
  meetingIds?: string[];
  confirmPublished?: boolean;
}

export async function generate(opts: GenerateOptions) {
  const sql = db();
  await ensureMeetings(sql, opts.start, opts.end, todayISO());
  return sql.begin(async (tx) => {
    const { input, meetings: contextMeetings, assignments } = await loadSchedulingInput(tx, addDays(opts.start, -7), addDays(opts.end, 7));
    const meetings = contextMeetings.filter(m => m.date >= opts.start && m.date <= opts.end);
    if (!meetings.length) throw new HttpError(400, "Der er ingen møder i den valgte periode.");
    if (!input.roles.length) throw new HttpError(400, "Opret mindst én rolle, før du genererer et skema.");
    const targets = new Set(meetings.filter(m => !opts.meetingIds?.length || opts.meetingIds.includes(m.id)).map(m => m.id));
    const targetMeetings = meetings.filter((m) => targets.has(m.id));
    if (!targetMeetings.length) throw new HttpError(400, "De valgte møder findes ikke i perioden.");

    assertRegenerationAllowed(await statusesFor(tx, [...targets]), !!opts.confirmPublished);

    const lockedMeetings = new Set(contextMeetings.filter((m) => m.locked || !targets.has(m.id)).map((m) => m.id));
    input.fixed = fixedAssignmentsFor(assignments, lockedMeetings).map((a) => ({
      meetingId: a.meetingId,
      roleId: a.roleId,
      slot: a.slot,
      memberId: a.memberId,
    }));
    // Meetings that are not regenerated keep their (possibly empty) slots as is.
    const fixedKeys = new Set(input.fixed.map((f) => `${f.meetingId}|${f.roleId}|${f.slot}`));
    for (const m of contextMeetings) {
      if (!lockedMeetings.has(m.id)) continue;
      for (const r of m.requirements)
        for (let s = 0; s < r.count; s++)
          if (!fixedKeys.has(`${m.id}|${r.roleId}|${s}`)) input.fixed.push({ meetingId: m.id, roleId: r.roleId, slot: s, memberId: null });
    }
    const result = generateSchedule(input);

    const toWrite = targetMeetings.filter((m) => !m.locked).map((m) => m.id);
    if (toWrite.length) {
      await tx`delete from assignments where meeting_id = any(${toWrite}::uuid[]) and not locked`;
      const writeSet = new Set(toWrite);
      const rows = result.assignments
        .filter((a) => !a.fixed && writeSet.has(a.meetingId))
        .map((a) => ({ meetingId: a.meetingId, roleId: a.roleId, slot: a.slot, memberId: a.memberId, source: "auto", reason: a.reason ?? null }));
      for (let i = 0; i < rows.length; i += 500) {
        await tx`insert into assignments ${tx(rows.slice(i, i + 500), "meetingId", "roleId", "slot", "memberId", "source", "reason")}
          on conflict (meeting_id, role_id, slot) do nothing`;
      }
    }

    if (!opts.meetingIds?.length) {
      await attachToSchedule(tx, opts.start, opts.end, meetings.map((m) => m.id));
    } else {
      const loose = targetMeetings.filter((m) => !m.scheduleId);
      for (const m of loose) {
        const [cover] = await tx<{ id: string }[]>`select id from schedules where start_date <= ${m.date} and end_date >= ${m.date} limit 1`;
        if (cover) await tx`update meetings set schedule_id = ${cover.id} where id = ${m.id}`;
        else await attachToSchedule(tx, startOfMonth(m.date), endOfMonth(m.date), [m.id]);
      }
    }
    await tx`update schedules set updated_at = now() where id in (select schedule_id from meetings where id = any(${[...targets]}::uuid[]))`;

    return {
      meetings: targetMeetings.length,
      slots: result.assignments.filter((a) => targets.has(a.meetingId)).length,
      unassigned: result.assignments.filter((a) => targets.has(a.meetingId) && !a.memberId).length,
      conflicts: result.conflicts.filter((c) => targets.has(c.meetingId)).length,
      elapsedMs: result.elapsedMs,
      timedOut: result.timedOut,
    };
  });
}

async function meetingContext(tx: Tx, meetingId: string) {
  const m = await getMeeting(tx, meetingId);
  if (!m) throw new HttpError(404, "Mødet findes ikke.");
  if (m.status === "cancelled") throw new HttpError(400, "Mødet er aflyst.");
  return { meeting: m, start: startOfMonth(m.date), end: endOfMonth(m.date) };
}

type SlotRef = { meetingId: string; roleId: string; slot: number };
const sameSlot = (a: SlotRef, b: SlotRef) => a.meetingId === b.meetingId && a.roleId === b.roleId && a.slot === b.slot;
const conflictKey = (c: Conflict) => `${c.type}|${c.meetingId}|${c.roleId ?? ""}|${c.slot ?? ""}|${c.memberId ?? ""}`;

/**
 * Apply manual slot changes after validating them. Hard-constraint violations
 * introduced by the change are rejected unless `force` is set.
 */
export async function applyManualChanges(changes: Array<SlotRef & { memberId: string | null }>, force: boolean) {
  const sql = db();
  return sql.begin(async (tx) => {
    const ranges = await Promise.all(changes.map((c) => meetingContext(tx, c.meetingId)));
    const start = ranges.map((r) => r.start).sort()[0];
    const end = ranges.map((r) => r.end).sort().at(-1)!;
    const { input, assignments, meetings } = await loadSchedulingInput(tx, start, end);
    for (const c of changes) {
      const meeting = meetings.find((m) => m.id === c.meetingId)!;
      const req = meeting.requirements.find((r) => r.roleId === c.roleId);
      if (!req && c.memberId) throw new HttpError(400, "Rollen er ikke påkrævet på dette møde.");
      if (req && c.slot >= req.count && c.memberId) throw new HttpError(400, "Pladsen findes ikke for rollen på dette møde.");
      const locked = assignments.find((a) => sameSlot(a, c))?.locked;
      if (locked) throw new HttpError(409, "Tildelingen er låst. Lås den op for at ændre den.");
      if (meeting.locked) throw new HttpError(409, "Mødet er låst. Lås mødet op for at ændre det.");
    }
    const ctx = new SchedulingContext(input);
    const before = new Set(validateAssignments(ctx, assignments).map(conflictKey));
    const after = assignments.filter((a) => !changes.some((c) => sameSlot(a, c))).map((a) => ({ ...a }));
    for (const c of changes) after.push({ ...c, id: "", locked: false, source: "manual", reason: null });
    const newConflicts = validateAssignments(ctx, after).filter((c) => !before.has(conflictKey(c)));
    if (newConflicts.length && !force) {
      throw new HttpError(422, "Ændringen bryder en eller flere regler.", { conflicts: newConflicts });
    }
    for (const c of changes) {
      await upsertAssignment(tx, { ...c, source: "manual", reason: c.memberId ? null : "Fjernet manuelt." });
    }
    return { conflicts: newConflicts };
  });
}

export async function swapSlots(a: SlotRef, b: SlotRef, force: boolean) {
  const sql = db();
  const rows = await sql<{ meetingId: string; roleId: string; slot: number; memberId: string | null }[]>`
    select meeting_id, role_id, slot, member_id from assignments
    where (meeting_id = ${a.meetingId} and role_id = ${a.roleId} and slot = ${a.slot})
       or (meeting_id = ${b.meetingId} and role_id = ${b.roleId} and slot = ${b.slot})`;
  const memberA = rows.find((r) => sameSlot(r, a))?.memberId ?? null;
  const memberB = rows.find((r) => sameSlot(r, b))?.memberId ?? null;
  if (!memberA && !memberB) throw new HttpError(400, "Der er ingen personer at bytte.");
  return applyManualChanges([{ ...a, memberId: memberB }, { ...b, memberId: memberA }], force);
}

export async function candidatesFor(target: SlotRef) {
  const sql = db();
  const { start, end } = await meetingContext(sql, target.meetingId);
  const { input, assignments } = await loadSchedulingInput(sql, start, end);
  return explainCandidates(input, assignments, target);
}

/** Copy a previous period onto a new one, matching meetings by weekday order. */
export async function duplicate(opts: { sourceStart: string; sourceEnd: string; targetStart: string; targetEnd: string; confirmPublished?: boolean }) {
  const sql = db();
  await ensureMeetings(sql, opts.targetStart, opts.targetEnd, todayISO());
  return sql.begin(async (tx) => {
    const roles = await listRoles(tx);
    const src = await listMeetings(tx, opts.sourceStart, opts.sourceEnd, roles);
    const srcAssign = await listAssignments(tx, opts.sourceStart, opts.sourceEnd);
    const { input, meetings: target, assignments: tgtAssign } = await loadSchedulingInput(tx, opts.targetStart, opts.targetEnd);
    if (!src.length) throw new HttpError(400, "Der er ingen møder i kildeperioden.");
    if (!target.length) throw new HttpError(400, "Der er ingen møder i målperioden.");
    assertRegenerationAllowed(await statusesFor(tx, target.map((m) => m.id)), !!opts.confirmPublished);

    const byWeekday = (list: Meeting[]) => {
      const map = new Map<number, Meeting[]>();
      for (const m of list) map.set(weekdayOf(m.date), [...(map.get(weekdayOf(m.date)) ?? []), m]);
      return map;
    };
    const srcMap = byWeekday(src);
    const ctx = new SchedulingContext(input);
    const locked = new Set(tgtAssign.filter((a) => a.locked).map((a) => `${a.meetingId}|${a.roleId}|${a.slot}`));
    const working = tgtAssign.filter((a) => a.locked || target.find((m) => m.id === a.meetingId)?.locked).map((a) => ({ ...a }));
    let copied = 0;
    let skipped = 0;

    for (const [wd, list] of byWeekday(target)) {
      const sources = srcMap.get(wd) ?? [];
      for (let i = 0; i < list.length; i++) {
        const tm = list[i];
        if (tm.locked) continue;
        const sm = sources.length ? sources[i % sources.length] : null;
        await tx`delete from assignments where meeting_id = ${tm.id} and not locked`;
        for (const req of tm.requirements) {
          for (let slot = 0; slot < req.count; slot++) {
            if (locked.has(`${tm.id}|${req.roleId}|${slot}`)) continue;
            const from = sm ? srcAssign.find((a) => a.meetingId === sm.id && a.roleId === req.roleId && a.slot === slot) : null;
            let memberId = from?.memberId ?? null;
            let reason: string | null = memberId ? null : "Ingen tildeling i kildeskemaet.";
            if (memberId) {
              const candidate = [...working, { meetingId: tm.id, roleId: req.roleId, slot, memberId }];
              const problems = validateAssignments(ctx, candidate).filter((c) => c.meetingId === tm.id && c.memberId === memberId && c.type !== "spouse");
              if (problems.length) {
                reason = `Kunne ikke kopieres: ${problems[0].message}`;
                memberId = null;
                skipped++;
              } else copied++;
            }
            working.push({ id: "", meetingId: tm.id, roleId: req.roleId, slot, memberId, locked: false, source: "duplicate", reason });
            await upsertAssignment(tx, { meetingId: tm.id, roleId: req.roleId, slot, memberId, source: "duplicate", reason });
          }
        }
      }
    }
    // Spouse rules are checked on the whole meeting: release violating copies.
    const spouse = validateAssignments(ctx, working).filter((c) => c.type === "spouse" && !locked.has(`${c.meetingId}|${c.roleId}|${c.slot}`));
    for (const c of spouse) {
      await tx`update assignments set member_id = null, reason = ${"Kunne ikke kopieres: " + c.message}
        where meeting_id = ${c.meetingId} and role_id = ${c.roleId!} and slot = ${c.slot!} and not locked`;
      copied--;
      skipped++;
    }
    await attachToSchedule(tx, opts.targetStart, opts.targetEnd, target.map((m) => m.id));
    return { copied, skipped };
  });
}
