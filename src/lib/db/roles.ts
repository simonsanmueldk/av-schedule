import "server-only";
import type { Tx } from "./client";
import type { Role } from "../types";

interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  color: string;
  sortOrder: number;
  rotation?: "weekly" | "meeting";
  requiredCount: number;
  active: boolean;
  weekdays: number[] | null;
  compat: string[] | null;
  partners: string[] | null;
  qualifiedCount: number;
}

export async function listRoles(sql: Tx): Promise<Role[]> {
  const rows = await sql<RoleRow[]>`
    select r.id, r.name, r.description, r.color, r.sort_order, r.rotation, r.required_count, r.active,
      (select coalesce(array_agg(w.weekday order by w.weekday), '{}') from role_weekdays w where w.role_id = r.id) as weekdays,
      (select coalesce(array_agg(case when c.role_a = r.id then c.role_b else c.role_a end), '{}')
         from role_compatibility c where c.role_a = r.id or c.role_b = r.id) as compat,
      (select coalesce(array_agg(case when p.role_a = r.id then p.role_b else p.role_a end), '{}')
         from role_partners p where p.role_a = r.id or p.role_b = r.id) as partners,
      (select count(*)::int from member_qualifications q join team_members m on m.id = q.member_id
         where q.role_id = r.id and m.deleted_at is null and m.active) as qualified_count
    from roles r
    where r.deleted_at is null
    order by r.sort_order, r.name`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    color: r.color,
    sortOrder: r.sortOrder,
    rotation: r.rotation,
    requiredCount: r.requiredCount,
    active: r.active,
    weekdays: (r.weekdays ?? []).map(Number),
    compatibleWith: r.compat ?? [],
    partners: r.partners ?? [],
    qualifiedCount: r.qualifiedCount,
  }));
}

/** Names for every role ever created (including deleted) – used for history. */
export async function roleNameMap(sql: Tx): Promise<Map<string, { name: string; color: string; deleted: boolean }>> {
  const rows = await sql<{ id: string; name: string; color: string; deletedAt: Date | null }[]>`select id, name, color, deleted_at from roles`;
  return new Map(rows.map((r) => [r.id, { name: r.name, color: r.color, deleted: !!r.deletedAt }]));
}

export interface RoleInput {
  name: string;
  description?: string | null;
  color: string;
  rotation?: "weekly" | "meeting";
  requiredCount: number;
  active: boolean;
  weekdays: number[];
  compatibleWith: string[];
  partners: string[];
}

async function replaceLinks(sql: Tx, id: string, input: RoleInput) {
  await sql`delete from role_weekdays where role_id = ${id}`;
  if (input.weekdays.length) {
    await sql`insert into role_weekdays ${sql(input.weekdays.map((weekday) => ({ roleId: id, weekday })))}`;
  }
  await sql`delete from role_compatibility where role_a = ${id} or role_b = ${id}`;
  const compat = [...new Set(input.compatibleWith)].filter((o) => o !== id);
  if (compat.length) {
    await sql`insert into role_compatibility ${sql(compat.map((o) => (id < o ? { roleA: id, roleB: o } : { roleA: o, roleB: id })))}
      on conflict do nothing`;
  }
  await sql`delete from role_partners where role_a = ${id} or role_b = ${id}`;
  const partners = [...new Set(input.partners)].filter((o) => o !== id);
  if (partners.length) {
    await sql`insert into role_partners ${sql(partners.map((o) => (id < o ? { roleA: id, roleB: o } : { roleA: o, roleB: id })))}
      on conflict do nothing`;
  }
}

export async function createRole(sql: Tx, input: RoleInput): Promise<string> {
  const [{ next }] = await sql<{ next: number }[]>`select coalesce(max(sort_order), -1) + 1 as next from roles where deleted_at is null`;
  const [row] = await sql<{ id: string }[]>`
    insert into roles (name, description, color, sort_order, required_count, active, rotation)
    values (${input.name.trim()}, ${input.description ?? null}, ${input.color}, ${next}, ${input.requiredCount}, ${input.active}, ${input.rotation ?? "weekly"})
    returning id`;
  await replaceLinks(sql, row.id, input);
  return row.id;
}

export async function updateRole(sql: Tx, id: string, input: RoleInput): Promise<boolean> {
  const res = await sql`
    update roles set name = ${input.name.trim()}, description = ${input.description ?? null}, color = ${input.color},
      required_count = ${input.requiredCount}, active = ${input.active}, rotation = coalesce(${input.rotation ?? null}, rotation), updated_at = now()
    where id = ${id} and deleted_at is null`;
  if (res.count === 0) return false;
  await replaceLinks(sql, id, input);
  return true;
}

export async function reorderRoles(sql: Tx, ids: string[]) {
  for (let i = 0; i < ids.length; i++) await sql`update roles set sort_order = ${i} where id = ${ids[i]}`;
}

/** Hard delete when unused, otherwise soft delete so history keeps its role. */
export async function deleteRole(sql: Tx, id: string, today: string): Promise<"deleted" | "archived" | "missing"> {
  const [{ used }] = await sql<{ used: boolean }[]>`select exists(select 1 from assignments where role_id = ${id}) as used`;
  if (!used) {
    const res = await sql`delete from roles where id = ${id}`;
    return res.count ? "deleted" : "missing";
  }
  const res = await sql`update roles set deleted_at = now(), active = false where id = ${id} and deleted_at is null`;
  if (!res.count) return "missing";
  await sql`delete from role_weekdays where role_id = ${id}`;
  await sql`delete from role_compatibility where role_a = ${id} or role_b = ${id}`;
  await sql`delete from role_partners where role_a = ${id} or role_b = ${id}`;
  await sql`delete from member_qualifications where role_id = ${id}`;
  await sql`delete from spouse_restriction_roles where role_id = ${id}`;
  await sql`delete from spouse_restriction_partner_roles where role_id = ${id}`;
  await sql`delete from meeting_role_overrides where role_id = ${id}`;
  // Past assignments stay as history; unfilled slots and future meetings are released.
  await sql`delete from assignments a using meetings m
    where a.meeting_id = m.id and a.role_id = ${id} and (a.member_id is null or m.date >= ${today})`;
  return "archived";
}
