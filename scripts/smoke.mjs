// End-to-end smoke test against a running server and an EMPTY database.
// Usage: BASE_URL=http://localhost:3000 AUTH_USERNAME=… AUTH_PASSWORD=… node scripts/smoke.mjs
import assert from "node:assert/strict";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
let cookie = "";

async function call(method, path, body, { expect = 200, raw = false } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), cookie, origin: BASE },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  if (res.status !== expect) throw new Error(`${method} ${path} → ${res.status} (forventet ${expect}): ${await res.text()}`);
  return raw ? res : res.headers.get("content-type")?.includes("json") ? res.json() : res.text();
}
const step = (name) => console.log("✓", name);

await call("POST", "/api/auth/login", { username: process.env.AUTH_USERNAME, password: process.env.AUTH_PASSWORD });
step("login");

// Roles
const mixer = (await call("POST", "/api/roles", { name: "Mixer", color: "#257DE0", requiredCount: 1, active: true, weekdays: [0, 4], compatibleWith: [], partners: [] })).id;
const pc = (await call("POST", "/api/roles", { name: "PC", color: "#F47230", requiredCount: 1, active: true, weekdays: [0, 4], compatibleWith: [], partners: [] })).id;
const mic = (await call("POST", "/api/roles", { name: "Mikrofon", color: "#00B894", requiredCount: 2, active: true, weekdays: [0, 4], compatibleWith: [], partners: [mixer] })).id;
const scene = (await call("POST", "/api/roles", { name: "Scene", color: "#F2A600", requiredCount: 1, active: true, weekdays: [0], compatibleWith: [pc], partners: [] })).id;
await call("PATCH", `/api/roles/${pc}`, { name: "PC", color: "#F47230", requiredCount: 1, active: true, weekdays: [0, 4], compatibleWith: [scene], partners: [] });
await call("POST", "/api/roles", { name: "mixer", color: "#257DE0", requiredCount: 1, active: true, weekdays: [], compatibleWith: [], partners: [] }, { expect: 409 });
const roles = await call("GET", "/api/roles");
assert.equal(roles.length, 4);
assert.deepEqual(roles.find((r) => r.id === scene).compatibleWith, [pc]);
step("roles + compatibility + duplicate-name guard");

// Members
const names = ["Anders", "Bente", "Carsten", "Dorthe", "Erik", "Frida", "Gustav", "Hanne", "Ib", "Jonas"];
const ids = {};
for (const [i, name] of names.entries()) {
  const quals = [[mixer, pc], [mic], [mixer, mic], [mic, scene], [pc, scene], [mic], [mixer, pc, scene], [mic, pc], [mixer], [scene, mic]][i];
  ids[name] = (await call("POST", "/api/members", { name, gender: i % 2 ? "soster" : "bror", active: true, qualifications: quals, spouseRule: null })).id;
}
// Bente may only do Mikrofon with Ib on Mixer (directional)
await call("PATCH", `/api/members/${ids.Bente}`, {
  name: "Bente", gender: "soster", active: true, qualifications: [mic],
  spouseRule: { spouseId: ids.Ib, enabled: true, roleIds: [mic], partnerRoleIds: [mixer] },
});
await call("POST", "/api/members", { name: "", gender: "bror", active: true, qualifications: [], spouseRule: null }, { expect: 400 });
step("members + spouse rule + validation");

// Absence & period
const today = new Date().toISOString().slice(0, 10);
const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
const start = `${ny}-${String(nm).padStart(2, "0")}-01`;
const end = new Date(Date.UTC(ny, nm, 0)).toISOString().slice(0, 10);
await call("POST", "/api/absences", { memberId: ids.Ib, kind: "range", startDate: start, endDate: `${start.slice(0, 8)}10` , reason: "Ferie" });
await call("POST", "/api/absences", { memberId: ids.Carsten, kind: "recurring", startDate: start, weekday: 4, intervalWeeks: 1 });
step("absences");

// Generate
const gen = await call("POST", "/api/schedule/generate", { start, end });
assert.ok(gen.meetings >= 8, "expected ~8-10 meetings");
let view = await call("GET", `/api/schedule?start=${start}&end=${end}`);
const meetingDate = Object.fromEntries(view.meetings.map((x) => [x.id, x.date]));
for (const a of view.assignments) {
  if (!a.memberId) continue;
  const d = meetingDate[a.meetingId];
  if (a.memberId === ids.Ib) assert.ok(d > `${start.slice(0, 8)}10`, "Ib absent");
  if (a.memberId === ids.Carsten) assert.notEqual(new Date(d).getUTCDay(), 4, "Carsten never Thursday");
  if (a.memberId === ids.Bente) {
    const ib = view.assignments.find((x) => x.meetingId === a.meetingId && x.roleId === mixer && x.memberId === ids.Ib);
    assert.ok(ib, "Bente only with Ib on Mixer");
  }
}
assert.equal(view.conflicts.length, 0, JSON.stringify(view.conflicts));
assert.equal(view.schedules.length, 1);
step(`generate (${gen.meetings} møder, ${gen.unassigned} ikke tildelt, ${gen.elapsedMs} ms), hard constraints hold`);

// Candidates + manual change validation
const first = view.meetings.find((x) => x.status === "scheduled");
const cands = await call("GET", `/api/assignments/candidates?meetingId=${first.id}&roleId=${mixer}&slot=0`);
assert.ok(cands[0].eligible);
const unqualified = cands.find((c) => c.memberId === ids.Bente);
assert.ok(!unqualified.eligible && unqualified.reasons.length);
const bad = await call("PUT", "/api/assignments", { meetingId: first.id, roleId: mixer, slot: 0, memberId: ids.Bente }, { expect: 422 });
assert.ok(bad.details.conflicts.some((c) => c.type === "unqualified"));
await call("PUT", "/api/assignments", { meetingId: first.id, roleId: mixer, slot: 0, memberId: ids.Bente, force: true });
view = await call("GET", `/api/schedule?start=${start}&end=${end}`);
assert.ok(view.conflicts.some((c) => c.type === "unqualified"));
step("replacement list + manual validation + forced conflict visible");

// Lock + regenerate keeps lock
const eligible = cands.find((c) => c.eligible);
await call("PUT", "/api/assignments", { meetingId: first.id, roleId: mixer, slot: 0, memberId: eligible.memberId });
await call("PATCH", "/api/assignments/lock", { meetingId: first.id, roleId: mixer, slot: 0, locked: true });
await call("PUT", "/api/assignments", { meetingId: first.id, roleId: mixer, slot: 0, memberId: null }, { expect: 409 });
await call("POST", "/api/schedule/generate", { start, end });
view = await call("GET", `/api/schedule?start=${start}&end=${end}`);
const kept = view.assignments.find((a) => a.meetingId === first.id && a.roleId === mixer && a.slot === 0);
assert.equal(kept.memberId, eligible.memberId);
assert.ok(kept.locked);
step("locked assignment survives regeneration");

// Swap two unlocked slots in another meeting
const second = view.meetings.filter((x) => x.status === "scheduled")[1];
const s1 = view.assignments.find((a) => a.meetingId === second.id && a.roleId === mic && a.slot === 0);
const s2 = view.assignments.find((a) => a.meetingId === second.id && a.roleId === mic && a.slot === 1);
if (s1?.memberId && s2?.memberId) {
  await call("POST", "/api/assignments/swap", { a: { meetingId: second.id, roleId: mic, slot: 0 }, b: { meetingId: second.id, roleId: mic, slot: 1 } });
  view = await call("GET", `/api/schedule?start=${start}&end=${end}`);
  assert.equal(view.assignments.find((a) => a.meetingId === second.id && a.roleId === mic && a.slot === 0).memberId, s2.memberId);
  step("swap");
}

// Publish → regeneration requires confirmation
const sched = view.schedules[0];
await call("PATCH", `/api/schedules/${sched.id}`, { status: "published" });
const blocked = await call("POST", "/api/schedule/generate", { start, end }, { expect: 409 });
assert.equal(blocked.code, "PUBLISHED_CONFIRM_REQUIRED");
await call("POST", "/api/schedule/generate", { start, end, confirmPublished: true });
step("published schedule protected");

// Meeting management: extra, override, cancel, lock meeting
const extraDate = `${start.slice(0, 8)}15`;
const extra = (await call("POST", "/api/meetings", { date: extraDate, startTime: "14:00", title: "Stævne" })).id;
await call("PATCH", `/api/meetings/${extra}`, { overrides: [{ roleId: scene, count: 0 }] });
await call("POST", "/api/schedule/generate", { start: extraDate, end: extraDate, meetingIds: [extra], confirmPublished: true });
view = await call("GET", `/api/schedule?start=${start}&end=${end}`);
const em = view.meetings.find((x) => x.id === extra);
assert.ok(!em.requirements.some((r) => r.roleId === scene));
assert.ok(view.assignments.some((a) => a.meetingId === extra && a.memberId));
const cancelMe = view.meetings.filter((x) => x.kind === "regular" && x.status === "scheduled").at(-1);
await call("PATCH", `/api/meetings/${cancelMe.id}`, { status: "cancelled" });
await call("DELETE", `/api/meetings/${cancelMe.id}`, null, { expect: 400 });
view = await call("GET", `/api/schedule?start=${start}&end=${end}`);
assert.equal(view.meetings.find((x) => x.id === cancelMe.id).status, "cancelled");
step("extra meeting, role override, cancel");

// Duplicate into following month
const s2start = new Date(Date.UTC(ny, nm, 1)).toISOString().slice(0, 10);
const s2end = new Date(Date.UTC(ny, nm + 1, 0)).toISOString().slice(0, 10);
const dup = await call("POST", "/api/schedule/duplicate", { sourceStart: start, sourceEnd: end, targetStart: s2start, targetEnd: s2end });
assert.ok(dup.copied > 0);
step(`duplicate (${dup.copied} kopieret, ${dup.skipped} sprunget over)`);

// Exports
for (const f of ["csv", "xlsx", "pdf"]) {
  const res = await call("GET", `/api/export?format=${f}&start=${start}&end=${end}`, null, { raw: true });
  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(buf.length > 200, f);
  if (f === "csv") assert.ok(buf.toString("utf8").includes("Mikrofon"));
  if (f === "pdf") assert.equal(buf.subarray(0, 4).toString(), "%PDF");
  if (f === "xlsx") assert.equal(buf.subarray(0, 2).toString(), "PK");
}
step("exports csv/xlsx/pdf");

// Stats, dashboard, settings
const stats = await call("GET", `/api/stats?start=${start}&end=${end}`);
assert.ok(stats.totals.assigned > 0 && stats.people.length === 10);
const empty = await call("GET", `/api/stats?start=${start}&end=${end}&memberId=&roleId=&weekday=`);
assert.ok(empty.perWeekday.some((d) => d.weekday === 4) && empty.perWeekday.some((d) => d.weekday === 0), "empty filters must not filter");
const filtered = await call("GET", `/api/stats?start=${start}&end=${end}&roleId=${mic}&weekday=0`);
assert.ok(filtered.perRole.every((r) => r.roleId === mic));
const dash = await call("GET", "/api/dashboard");
assert.ok(dash.setup.roles && dash.setup.members);
await call("PUT", "/api/settings", { scheduling: { weights: { fairness: 12, consecutive: 4, roleRotation: 3, weekdayBalance: 2, multiRole: 3 }, historyMonths: 4, timeLimitMs: 3000 } });
assert.equal((await call("GET", "/api/settings")).scheduling.historyMonths, 4);
await call("PUT", "/api/settings", { sheets: { spreadsheetId: "https://docs.google.com/spreadsheets/d/abc_DEF-123/edit", sheetName: "AV" } });
assert.equal((await call("GET", "/api/settings")).sheets.spreadsheetId, "abc_DEF-123");
step("statistics, dashboard, settings");

// History preserved when member removed & role deleted
const past = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
const pastId = (await call("POST", "/api/meetings", { date: past, startTime: "10:00", title: "Historik" })).id;
await call("POST", "/api/schedule/generate", { start: past, end: past, meetingIds: [pastId] });
await call("PUT", "/api/assignments", { meetingId: pastId, roleId: mic, slot: 0, memberId: ids.Jonas, force: true });
await call("DELETE", `/api/members/${ids.Jonas}`);
await call("DELETE", `/api/roles/${scene}`);
const hist = await call("GET", `/api/schedule?start=${past}&end=${past}`);
const sceneRow = hist.assignments.find((a) => a.meetingId === pastId && a.roleId === scene);
assert.ok(sceneRow?.memberId, "past assignment of deleted role kept");
assert.ok(hist.roles.some((r) => r.id === scene && r.name.includes("arkiveret")), "archived role shown for history");
assert.ok(hist.members.some((m) => m.id === ids.Jonas), "removed member name kept for history");
assert.equal(hist.assignments.find((a) => a.meetingId === pastId && a.roleId === mic && a.slot === 0).memberId, ids.Jonas);
assert.ok(!(await call("GET", "/api/members")).some((m) => m.id === ids.Jonas), "removed member hidden from team");
const future = await call("GET", `/api/schedule?start=${start}&end=${end}`);
assert.ok(!future.assignments.some((a) => a.roleId === scene), "future slots of deleted role released");
assert.equal(future.conflicts.filter((c) => c.roleId === scene).length, 0);
step("history preserved after deletions; future released");

// CSRF and logout
await call("POST", "/api/roles", { name: "X" }, { expect: 400 });
const res = await fetch(BASE + "/api/roles", { method: "POST", headers: { cookie, origin: "https://evil.example", "content-type": "application/json" }, body: "{}" });
assert.equal(res.status, 403);
await call("POST", "/api/auth/logout");
cookie = "";
await call("GET", "/api/roles", null, { expect: 401 });
step("cross-origin blocked, logout");
console.log("\nAlle smoke-tests bestod.");
