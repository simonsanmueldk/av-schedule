import "server-only";
import type { Tx } from "./client";
import type { Gender, Member, SpouseRuleDTO } from "../types";

interface MemberRow {
  id: string;
  name: string;
  gender: Gender;
  active: boolean;
  notes: string | null;
  maxPerMonth: number | null;
  allowedWeekdays: number[] | null;
  qualifications: string[] | null;
  priority: "low" | "normal" | "high" | null;
  ruleSpouseId: string | null;
  ruleEnabled: boolean | null;
  ruleRoles: string[] | null;
  rulePartnerRoles: string[] | null;
}

export async function listMembers(sql: Tx, opts: { includeDeleted?: boolean } = {}): Promise<Member[]> {
  const rows = await sql<MemberRow[]>`
    select m.id, m.name, m.gender, m.active, m.notes, m.max_per_month, m.allowed_weekdays,
      (select coalesce(array_agg(q.role_id), '{}') from member_qualifications q join roles r on r.id = q.role_id
        where q.member_id = m.id and r.deleted_at is null) as qualifications,
      m.priority,
      s.spouse_id as rule_spouse_id, s.enabled as rule_enabled,
      (select coalesce(array_agg(role_id), '{}') from spouse_restriction_roles where restriction_id = s.id) as rule_roles,
      (select coalesce(array_agg(role_id), '{}') from spouse_restriction_partner_roles where restriction_id = s.id) as rule_partner_roles
    from team_members m
    left join spouse_restrictions s on s.member_id = m.id
    where ${opts.includeDeleted ? sql`true` : sql`m.deleted_at is null`}
    order by m.name`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    gender: r.gender,
    active: r.active,
    notes: r.notes,
    maxPerMonth: r.maxPerMonth,
    allowedWeekdays: r.allowedWeekdays ? r.allowedWeekdays.map(Number) : null,
    qualifications: r.qualifications ?? [],
    priority: r.priority ?? "normal",
    spouseRule: r.ruleSpouseId
      ? { spouseId: r.ruleSpouseId, enabled: !!r.ruleEnabled, roleIds: r.ruleRoles ?? [], partnerRoleIds: r.rulePartnerRoles ?? [] }
      : null,
  }));
}

export async function memberNameMap(sql: Tx): Promise<Map<string, string>> {
  const rows = await sql<{ id: string; name: string }[]>`select id, name from team_members`;
  return new Map(rows.map((r) => [r.id, r.name]));
}

export interface MemberInput {
  name: string;
  gender: Gender;
  active: boolean;
  notes?: string | null;
  maxPerMonth?: number | null;
  allowedWeekdays?: number[] | null;
  qualifications: string[];
  priority?: "low" | "normal" | "high";
  spouseRule: SpouseRuleDTO | null;
}

async function saveLinks(sql: Tx, id: string, input: MemberInput) {
  await sql`delete from member_qualifications where member_id = ${id}`;
  const quals = [...new Set(input.qualifications)];
  if (quals.length) {
    await sql`insert into member_qualifications ${sql(quals.map((roleId) => ({ memberId: id, roleId })))}`;
  }
  if (!input.spouseRule) {
    await sql`delete from spouse_restrictions where member_id = ${id}`;
    return;
  }
  const rule = input.spouseRule;
  const [row] = await sql<{ id: string }[]>`
    insert into spouse_restrictions (member_id, spouse_id, enabled) values (${id}, ${rule.spouseId}, ${rule.enabled})
    on conflict (member_id) do update set spouse_id = excluded.spouse_id, enabled = excluded.enabled
    returning id`;
  await sql`delete from spouse_restriction_roles where restriction_id = ${row.id}`;
  await sql`delete from spouse_restriction_partner_roles where restriction_id = ${row.id}`;
  const roles = [...new Set(rule.roleIds)];
  const partnerRoles = [...new Set(rule.partnerRoleIds)];
  if (roles.length) await sql`insert into spouse_restriction_roles ${sql(roles.map((roleId) => ({ restrictionId: row.id, roleId })))}`;
  if (partnerRoles.length)
    await sql`insert into spouse_restriction_partner_roles ${sql(partnerRoles.map((roleId) => ({ restrictionId: row.id, roleId })))}`;
}

export async function createMember(sql: Tx, input: MemberInput): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into team_members (name, gender, active, notes, max_per_month, allowed_weekdays, priority)
    values (${input.name.trim()}, ${input.gender}, ${input.active}, ${input.notes ?? null}, ${input.maxPerMonth ?? null},
      ${input.allowedWeekdays && input.allowedWeekdays.length ? input.allowedWeekdays : null}::smallint[], ${input.priority ?? "normal"})
    returning id`;
  await saveLinks(sql, row.id, input);
  return row.id;
}

export async function updateMember(sql: Tx, id: string, input: MemberInput): Promise<boolean> {
  const res = await sql`
    update team_members set name = ${input.name.trim()}, gender = ${input.gender}, active = ${input.active},
      notes = ${input.notes ?? null}, max_per_month = ${input.maxPerMonth ?? null},
      allowed_weekdays = ${input.allowedWeekdays && input.allowedWeekdays.length ? input.allowedWeekdays : null}::smallint[],
      priority = ${input.priority ?? "normal"}, updated_at = now()
    where id = ${id} and deleted_at is null`;
  if (!res.count) return false;
  await saveLinks(sql, id, input);
  return true;
}

/**
 * Removes a member from the team. Past assignments are kept (soft delete);
 * unlocked future assignments are released so they can be re-planned.
 */
export async function deleteMember(sql: Tx, id: string, today: string): Promise<"deleted" | "archived" | "missing"> {
  await sql`delete from spouse_restrictions where member_id = ${id} or spouse_id = ${id}`;
  await sql`update assignments a set member_id = null, reason = 'Personen er fjernet fra holdet.', locked = false, updated_at = now()
    from meetings m where a.meeting_id = m.id and a.member_id = ${id} and m.date >= ${today}`;
  const [{ used }] = await sql<{ used: boolean }[]>`select exists(select 1 from assignments where member_id = ${id}) as used`;
  if (!used) {
    const res = await sql`delete from team_members where id = ${id}`;
    return res.count ? "deleted" : "missing";
  }
  const res = await sql`update team_members set deleted_at = now(), active = false where id = ${id} and deleted_at is null`;
  await sql`delete from absences where member_id = ${id}`;
  return res.count ? "archived" : "missing";
}
