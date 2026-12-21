import { describe, expect, it } from "vitest";
import { addDays, weekdayOf } from "@/lib/dates";
import {
  explainCandidates,
  generateSchedule,
  SchedulingContext,
  validateAssignments,
  isAbsenceOn,
  type SchedulerInput,
  type SMember,
  type SMeeting,
} from "@/lib/scheduler";
import { assertRegenerationAllowed, fixedAssignmentsFor, RuleError } from "@/lib/schedule-rules";

const roles = [
  { id: "mixer", name: "Mixer", sortOrder: 0 },
  { id: "pc", name: "PC", sortOrder: 1 },
  { id: "mic", name: "Mikrofon", sortOrder: 2 },
  { id: "scene", name: "Scene", sortOrder: 3 },
];

function member(id: string, qualifications: string[], extra: Partial<SMember> = {}): SMember {
  return { id, name: id.toUpperCase(), active: true, qualifications, ...extra };
}

/** Thursdays and Sundays from 2027-01-03 (a Sunday). */
function meetings(n: number, req: Record<string, number>): SMeeting[] {
  const out: SMeeting[] = [];
  let d = "2027-01-03";
  while (out.length < n) {
    const wd = weekdayOf(d);
    if (wd === 0 || wd === 4) out.push({ id: `m${out.length}`, date: d, requirements: Object.entries(req).map(([roleId, count]) => ({ roleId, count })) });
    d = addDays(d, 1);
  }
  return out;
}

function base(partial: Partial<SchedulerInput>): SchedulerInput {
  return {
    meetings: [],
    members: [],
    roles,
    compatibility: [],
    absences: [],
    spouseRules: [],
    fixed: [],
    history: [],
    historyMeetings: [],
    timeLimitMs: 1500,
    ...partial,
  };
}

function assignedTo(result: ReturnType<typeof generateSchedule>, meetingId: string, roleId: string) {
  return result.assignments.filter((a) => a.meetingId === meetingId && a.roleId === roleId).map((a) => a.memberId);
}

describe("hard constraints", () => {
  it("only assigns qualified members", () => {
    const r = generateSchedule(base({
      meetings: meetings(6, { mixer: 1, pc: 1 }),
      members: [member("a", ["mixer"]), member("b", ["pc"]), member("c", ["mixer", "pc"]), member("d", ["mic"])],
    }));
    for (const a of r.assignments) {
      if (!a.memberId) continue;
      expect(["a", "b", "c", "d"].find((x) => x === a.memberId)).toBeDefined();
      const q = { a: ["mixer"], b: ["pc"], c: ["mixer", "pc"], d: ["mic"] }[a.memberId as "a"];
      expect(q).toContain(a.roleId);
    }
    expect(r.unassigned).toBe(0);
    expect(r.conflicts).toHaveLength(0);
  });

  it("never assigns unavailable members (single, range and recurring absences)", () => {
    const ms = meetings(8, { mixer: 1 });
    const r = generateSchedule(base({
      meetings: ms,
      members: [member("a", ["mixer"]), member("b", ["mixer"]), member("c", ["mixer"])],
      absences: [
        { memberId: "a", kind: "range", startDate: ms[0].date, endDate: ms[3].date },
        { memberId: "b", kind: "single", startDate: ms[5].date },
        { memberId: "c", kind: "recurring", startDate: "2027-01-01", weekday: 0, intervalWeeks: 1 },
      ],
    }));
    const ctx = new SchedulingContext(base({ meetings: ms, members: [], absences: [] }));
    for (const a of r.assignments) {
      const date = ctx.meetingById.get(a.meetingId)!.date;
      if (a.memberId === "a") expect(date > ms[3].date).toBe(true);
      if (a.memberId === "b") expect(date).not.toBe(ms[5].date);
      if (a.memberId === "c") expect(weekdayOf(date)).not.toBe(0);
    }
    expect(r.conflicts).toHaveLength(0);
  });

  it("recurring absences respect the week interval", () => {
    const abs = { memberId: "a", kind: "recurring" as const, startDate: "2027-01-04", weekday: 4, intervalWeeks: 2 };
    expect(isAbsenceOn(abs, "2027-01-07")).toBe(true);
    expect(isAbsenceOn(abs, "2027-01-14")).toBe(false);
    expect(isAbsenceOn(abs, "2027-01-21")).toBe(true);
    expect(isAbsenceOn(abs, "2027-01-03")).toBe(false);
  });

  it("never assigns inactive members", () => {
    const r = generateSchedule(base({
      meetings: meetings(6, { mixer: 1 }),
      members: [member("a", ["mixer"], { active: false }), member("b", ["mixer"])],
    }));
    expect(r.assignments.every((a) => a.memberId === "b")).toBe(true);
  });

  it("prevents double bookings unless roles are compatible", () => {
    const ms = meetings(1, { mixer: 1, pc: 1 });
    const only = [member("a", ["mixer", "pc"])];
    const strict = generateSchedule(base({ meetings: ms, members: only }));
    expect(strict.assignments.filter((a) => a.memberId === "a")).toHaveLength(1);
    expect(strict.unassigned).toBe(1);
    expect(strict.assignments.find((a) => !a.memberId)?.reason).toBe("Alle kvalificerede personer har allerede en anden opgave.");

    const compat = generateSchedule(base({ meetings: ms, members: only, compatibility: [["mixer", "pc"]] }));
    expect(compat.assignments.filter((a) => a.memberId === "a")).toHaveLength(2);
    expect(compat.unassigned).toBe(0);
    expect(compat.conflicts).toHaveLength(0);
  });

  it("prefers different people over compatible double roles", () => {
    const r = generateSchedule(base({
      meetings: meetings(1, { mixer: 1, pc: 1 }),
      members: [member("a", ["mixer", "pc"]), member("b", ["pc"])],
      compatibility: [["mixer", "pc"]],
    }));
    expect(assignedTo(r, "m0", "mixer")).toEqual(["a"]);
    expect(assignedTo(r, "m0", "pc")).toEqual(["b"]);
  });

  it("supports roles requiring multiple people and never reuses a person in the same role", () => {
    const r = generateSchedule(base({
      meetings: meetings(4, { mic: 3 }),
      members: ["a", "b", "c", "d", "e"].map((id) => member(id, ["mic"])),
    }));
    for (const id of ["m0", "m1", "m2", "m3"]) {
      const people = assignedTo(r, id, "mic");
      expect(people).toHaveLength(3);
      expect(new Set(people).size).toBe(3);
    }
    expect(r.unassigned).toBe(0);
  });

  it("works with dynamic, arbitrary role ids", () => {
    const dyn = [{ id: "x-1", name: "Lys", sortOrder: 0 }, { id: "y-2", name: "Stream", sortOrder: 1 }];
    const r = generateSchedule(base({
      roles: dyn,
      meetings: meetings(4, { "x-1": 1, "y-2": 2 }),
      members: [member("a", ["x-1"]), member("b", ["y-2"]), member("c", ["y-2", "x-1"]), member("d", ["y-2"])],
    }));
    expect(r.assignments).toHaveLength(12);
    expect(r.unassigned).toBe(0);
    expect(r.conflicts).toHaveLength(0);
  });

  it("respects capacities: never assigns more people than required", () => {
    const r = generateSchedule(base({
      meetings: meetings(3, { mixer: 1 }),
      members: ["a", "b", "c", "d"].map((id) => member(id, ["mixer"])),
    }));
    expect(r.assignments).toHaveLength(3);
  });

  it("respects individual weekday and monthly limits", () => {
    const ms = meetings(8, { mixer: 1 });
    const r = generateSchedule(base({
      meetings: ms,
      members: [member("a", ["mixer"], { allowedWeekdays: [4] }), member("b", ["mixer"], { maxPerMonth: 2 }), member("c", ["mixer"])],
    }));
    const ctx = new SchedulingContext(base({ meetings: ms }));
    const bByMonth = new Map<string, number>();
    for (const a of r.assignments) {
      const info = ctx.meetingById.get(a.meetingId)!;
      if (a.memberId === "a") expect(info.weekday).toBe(4);
      if (a.memberId === "b") bByMonth.set(info.month, (bByMonth.get(info.month) ?? 0) + 1);
    }
    for (const n of bByMonth.values()) expect(n).toBeLessThanOrEqual(2);
  });
});

describe("directional spouse restriction", () => {
  const rule = { memberId: "anna", spouseId: "bo", enabled: true, roleIds: ["mic"], partnerRoleIds: ["mixer"] };

  it("only assigns the restricted member when the spouse has the partner role", () => {
    const r = generateSchedule(base({
      meetings: meetings(10, { mixer: 1, mic: 1 }),
      members: [member("anna", ["mic"]), member("bo", ["mixer"]), member("carl", ["mixer"]), member("dan", ["mic"])],
      spouseRules: [rule],
    }));
    let annaCount = 0;
    for (const id of r.assignments.map((a) => a.meetingId)) {
      if (assignedTo(r, id, "mic").includes("anna")) {
        annaCount++;
        expect(assignedTo(r, id, "mixer")).toContain("bo");
      }
    }
    expect(annaCount).toBeGreaterThan(0);
    expect(r.conflicts).toHaveLength(0);
  });

  it("is directional: the spouse may work with others", () => {
    const r = generateSchedule(base({
      meetings: meetings(10, { mixer: 1, mic: 1 }),
      members: [member("anna", ["mic"]), member("bo", ["mixer"]), member("dan", ["mic"])],
      spouseRules: [rule],
    }));
    const boWithoutAnna = [...new Set(r.assignments.map((a) => a.meetingId))].filter(
      (id) => assignedTo(r, id, "mixer").includes("bo") && !assignedTo(r, id, "mic").includes("anna"),
    );
    expect(boWithoutAnna.length).toBeGreaterThan(0);
    expect(r.conflicts).toHaveLength(0);
  });

  it("does not assign the restricted member when the spouse is unavailable", () => {
    const ms = meetings(2, { mixer: 1, mic: 1 });
    const r = generateSchedule(base({
      meetings: ms,
      members: [member("anna", ["mic"]), member("bo", ["mixer"]), member("carl", ["mixer"])],
      spouseRules: [rule],
      absences: [{ memberId: "bo", kind: "range", startDate: ms[0].date, endDate: ms[1].date }],
    }));
    expect(r.assignments.some((a) => a.memberId === "anna")).toBe(false);
    const empty = r.assignments.filter((a) => a.roleId === "mic");
    expect(empty.every((a) => a.memberId === null)).toBe(true);
    expect(empty[0].reason).toBe("Den påkrævede ægtefælle er ikke tilgængelig.");
  });

  it("does not assign the restricted member when the spouse cannot do the partner role", () => {
    const r = generateSchedule(base({
      meetings: meetings(2, { mixer: 1, mic: 1 }),
      members: [member("anna", ["mic"]), member("bo", ["pc"]), member("carl", ["mixer"])],
      spouseRules: [rule],
    }));
    expect(r.assignments.some((a) => a.memberId === "anna")).toBe(false);
  });

  it("disabled restrictions are ignored", () => {
    const r = generateSchedule(base({
      meetings: meetings(2, { mixer: 1, mic: 1 }),
      members: [member("anna", ["mic"]), member("carl", ["mixer"]), member("bo", ["pc"])],
      spouseRules: [{ ...rule, enabled: false }],
    }));
    expect(r.assignments.filter((a) => a.memberId === "anna")).toHaveLength(2);
  });

  it("validation flags a manual violation", () => {
    const ms = meetings(1, { mixer: 1, mic: 1 });
    const input = base({ meetings: ms, members: [member("anna", ["mic"]), member("bo", ["mixer"]), member("carl", ["mixer"])], spouseRules: [rule] });
    const conflicts = validateAssignments(new SchedulingContext(input), [
      { meetingId: "m0", roleId: "mic", slot: 0, memberId: "anna" },
      { meetingId: "m0", roleId: "mixer", slot: 0, memberId: "carl" },
    ]);
    expect(conflicts.map((c) => c.type)).toEqual(["spouse"]);
  });
});

describe("fairness", () => {
  it("distributes assignments evenly among equally available members", () => {
    const r = generateSchedule(base({
      meetings: meetings(20, { mixer: 1 }),
      members: ["a", "b", "c", "d"].map((id) => member(id, ["mixer"])),
    }));
    const counts = ["a", "b", "c", "d"].map((id) => r.assignments.filter((a) => a.memberId === id).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });

  it("avoids consecutive meetings when alternatives exist", () => {
    const r = generateSchedule(base({
      meetings: meetings(12, { mixer: 1 }),
      members: ["a", "b", "c"].map((id) => member(id, ["mixer"])),
    }));
    const seq = r.assignments.map((a) => a.memberId);
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
  });

  it("rotates roles for people qualified for several", () => {
    const r = generateSchedule(base({
      meetings: meetings(12, { mixer: 1, pc: 1 }),
      members: ["a", "b", "c", "d"].map((id) => member(id, ["mixer", "pc"])),
    }));
    for (const id of ["a", "b", "c", "d"]) {
      const mine = r.assignments.filter((a) => a.memberId === id);
      const mixer = mine.filter((a) => a.roleId === "mixer").length;
      expect(Math.abs(mixer - (mine.length - mixer))).toBeLessThanOrEqual(2);
    }
  });

  it("balances Thursday and Sunday assignments", () => {
    const r = generateSchedule(base({
      meetings: meetings(16, { mixer: 1 }),
      members: ["a", "b"].map((id) => member(id, ["mixer"])),
      weights: { consecutive: 0 },
    }));
    const ctx = new SchedulingContext(base({ meetings: meetings(16, { mixer: 1 }) }));
    for (const id of ["a", "b"]) {
      const mine = r.assignments.filter((a) => a.memberId === id);
      const thu = mine.filter((a) => ctx.meetingById.get(a.meetingId)!.weekday === 4).length;
      expect(Math.abs(thu - (mine.length - thu))).toBeLessThanOrEqual(2);
    }
  });

  it("is fair relative to availability, not raw counts", () => {
    const ms = meetings(16, { mixer: 1 });
    // c is away for half the period; a and b should not both be starved compared to c
    const r = generateSchedule(base({
      meetings: ms,
      members: ["a", "b", "c"].map((id) => member(id, ["mixer"])),
      absences: [{ memberId: "c", kind: "range", startDate: ms[0].date, endDate: ms[7].date }],
    }));
    const c = r.assignments.filter((a) => a.memberId === "c").length;
    const a = r.assignments.filter((x) => x.memberId === "a").length;
    expect(c).toBeGreaterThanOrEqual(2);
    expect(c).toBeLessThanOrEqual(a + 1);
  });

  it("balances against historical assignments", () => {
    const ms = meetings(6, { mixer: 1 });
    const history = Array.from({ length: 6 }, (_, i) => ({ meetingId: `h${i}`, date: addDays("2026-12-01", i * 3), roleId: "mixer", memberId: "a" }));
    const r = generateSchedule(base({
      meetings: ms,
      members: ["a", "b", "c"].map((id) => member(id, ["mixer"])),
      history,
      historyMeetings: history.map((h) => ({ id: h.meetingId, date: h.date, roleIds: ["mixer"] })),
    }));
    const a = r.assignments.filter((x) => x.memberId === "a").length;
    expect(a).toBeLessThanOrEqual(1);
  });
});

describe("locks, publishing and impossible schedules", () => {
  it("preserves locked assignments even if suboptimal", () => {
    const r = generateSchedule(base({
      meetings: meetings(4, { mixer: 1 }),
      members: ["a", "b"].map((id) => member(id, ["mixer"])),
      fixed: [
        { meetingId: "m0", roleId: "mixer", slot: 0, memberId: "a" },
        { meetingId: "m1", roleId: "mixer", slot: 0, memberId: "a" },
      ],
    }));
    expect(assignedTo(r, "m0", "mixer")).toEqual(["a"]);
    expect(assignedTo(r, "m1", "mixer")).toEqual(["a"]);
    expect(r.assignments.filter((a) => a.fixed)).toHaveLength(2);
  });

  it("selects locked slots and whole locked meetings as fixed", () => {
    const fixed = fixedAssignmentsFor(
      [
        { meetingId: "m0", locked: true },
        { meetingId: "m1", locked: false },
        { meetingId: "m2", locked: false },
      ],
      new Set(["m2"]),
    );
    expect(fixed.map((f) => f.meetingId)).toEqual(["m0", "m2"]);
  });

  it("requires confirmation to regenerate a published schedule", () => {
    expect(() => assertRegenerationAllowed(["draft"], false)).not.toThrow();
    expect(() => assertRegenerationAllowed(["draft", "published"], false)).toThrow(RuleError);
    expect(() => assertRegenerationAllowed(["published"], true)).not.toThrow();
  });

  it("leaves roles unassigned with a Danish explanation when impossible", () => {
    const ms = meetings(2, { mixer: 1, scene: 1 });
    const r = generateSchedule(base({
      meetings: ms,
      members: [member("a", ["mixer"])],
      absences: [{ memberId: "a", kind: "single", startDate: ms[1].date }],
    }));
    const scene = r.assignments.filter((a) => a.roleId === "scene");
    expect(scene.every((a) => a.memberId === null && a.reason === "Ingen aktive personer er kvalificerede til rollen.")).toBe(true);
    const mixer1 = r.assignments.find((a) => a.meetingId === "m1" && a.roleId === "mixer")!;
    expect(mixer1.memberId).toBeNull();
    expect(mixer1.reason).toBe("Ingen kvalificerede personer er tilgængelige.");
    expect(r.unassigned).toBe(3);
  });

  it("terminates within the time limit on a larger problem", () => {
    const members = Array.from({ length: 30 }, (_, i) => member(`p${i}`, roles.filter((_, j) => (i + j) % 2 === 0).map((r) => r.id)));
    const r = generateSchedule(base({ meetings: meetings(60, { mixer: 1, pc: 1, mic: 2, scene: 1 }), members, timeLimitMs: 2000 }));
    expect(r.elapsedMs).toBeLessThan(4000);
    expect(r.unassigned).toBe(0);
    expect(r.conflicts).toHaveLength(0);
  });
});

describe("replacement suggestions", () => {
  it("lists eligible members first and explains the rest", () => {
    const ms = meetings(1, { mixer: 1, mic: 1 });
    const input = base({
      meetings: ms,
      members: [member("a", ["mixer"]), member("b", ["mixer"], { active: false }), member("c", ["mic"]), member("d", ["mixer", "mic"])],
      absences: [{ memberId: "d", kind: "single", startDate: ms[0].date, reason: "Ferie" }],
    });
    const list = explainCandidates(input, [{ meetingId: "m0", roleId: "mic", slot: 0, memberId: "c" }], { meetingId: "m0", roleId: "mixer", slot: 0 });
    expect(list[0]).toMatchObject({ memberId: "a", eligible: true });
    const byId = Object.fromEntries(list.map((c) => [c.memberId, c]));
    expect(byId.b.reasons).toContain("Personen er inaktiv.");
    expect(byId.c.reasons[0]).toMatch(/Ikke kvalificeret/);
    expect(byId.d.reasons).toContain("Fravær: Ferie.");
  });
});

describe("rotation", () => {
  const weekly = { ...roles[0], rotation: "weekly" as const };
  const host = { ...roles[1], rotation: "meeting" as const };
  const pair = meetings(3, {mixer:1}).slice(1);
  const a = member("a",["mixer"]), b = member("b",["mixer"]);
  it("chooses someone free both days", () => {
    const r = generateSchedule(base({roles:[weekly], meetings:pair, members:[a,b],
      absences:[{kind:"single",memberId:"a",startDate:pair[1].date}]}));
    expect(r.assignments.map(x=>x.memberId)).toEqual(["b","b"]);
  });
  it("splits if needed to fill both days", () => {
    const r = generateSchedule(base({roles:[weekly], meetings:pair, members:[{...a,allowedWeekdays:[4]},{...b,allowedWeekdays:[0]}]}));
    expect(r.assignments.map(x=>x.memberId)).toEqual(["a","b"]);
  });
  it("alternates every meeting, also Sunday to Thursday", () => {
    const r = generateSchedule(base({roles:[host], meetings:meetings(6,{pc:1}), members:["a","b"].map(x=>member(x,["pc"]))}));
    expect(r.unassigned).toBe(0);
    for(let i=1;i<6;i++) expect(r.assignments[i].memberId).not.toBe(r.assignments[i-1].memberId);
  });
  it("keeps locked Thursday across a month boundary", () => {
    const r = generateSchedule(base({roles:[weekly], meetings:pair.map((m,i)=>({...m,date:i?"2027-05-02":"2027-04-29"})), members:[a,b], fixed:[{meetingId:pair[0].id,roleId:"mixer",slot:0,memberId:"b"}]}));
    expect(r.assignments.map(x=>x.memberId)).toEqual(["b","b"]);
  });
});


it("prefers high priority across the person’s qualifications", () => {
  const result = generateSchedule(base({ meetings: meetings(8, { mixer: 1 }), members: [member("a", ["mixer"], { priority: "high" }), member("b", ["mixer"]), member("c", ["mixer"], { priority: "low" })] }));
  expect(result.assignments.every(a => a.memberId === "a")).toBe(true);
});
it("uses low priority when higher priority is unavailable", () => {
  const ms = meetings(1, { mixer: 1 });
  const result = generateSchedule(base({ meetings: ms, members: [member("a", ["mixer"], { priority: "high" }), member("b", ["mixer"], { priority: "low" })], absences: [{ memberId: "a", kind: "single", startDate: ms[0].date }] }));
  expect(result.assignments[0].memberId).toBe("b");
});
