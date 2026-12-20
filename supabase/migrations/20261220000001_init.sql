-- AV Schedule – initial schema
-- Weekdays follow JavaScript convention: 0 = søndag, 1 = mandag … 6 = lørdag.
-- Historical data is preserved: team members and roles are soft-deleted
-- (deleted_at) and foreign keys from assignments use ON DELETE RESTRICT.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------
create table roles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  description text,
  color text not null default '#7C3AED' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order integer not null default 0,
  required_count integer not null default 1 check (required_count between 1 and 20),
  active boolean not null default true,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index roles_name_unique on roles (lower(name)) where deleted_at is null;
create index roles_sort_idx on roles (sort_order);

-- Which recurring weekdays require a role
create table role_weekdays (
  role_id uuid not null references roles(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  primary key (role_id, weekday)
);

-- Roles that may be performed by the same person in one meeting (unordered pair, a < b)
create table role_compatibility (
  role_a uuid not null references roles(id) on delete cascade,
  role_b uuid not null references roles(id) on delete cascade,
  primary key (role_a, role_b),
  check (role_a < role_b)
);

-- Partner roles (unordered pair, a < b): roles that naturally pair up,
-- used as suggestions when configuring spouse restrictions.
create table role_partners (
  role_a uuid not null references roles(id) on delete cascade,
  role_b uuid not null references roles(id) on delete cascade,
  primary key (role_a, role_b),
  check (role_a < role_b)
);

-- ---------------------------------------------------------------------------
-- Team members
-- ---------------------------------------------------------------------------
create table team_members (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  gender text not null check (gender in ('bror', 'soster')),
  active boolean not null default true,
  notes text,
  -- Individual scheduling restrictions (hard constraints when set)
  max_per_month integer check (max_per_month is null or max_per_month between 1 and 31),
  allowed_weekdays smallint[] check (allowed_weekdays is null or allowed_weekdays <@ array[0,1,2,3,4,5,6]::smallint[]),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index team_members_active_idx on team_members (active) where deleted_at is null;

create table member_qualifications (
  member_id uuid not null references team_members(id) on delete cascade,
  role_id uuid not null references roles(id) on delete cascade,
  primary key (member_id, role_id)
);
create index member_qualifications_role_idx on member_qualifications (role_id);

-- Directional spouse restriction: when member_id is assigned to one of the
-- restricted roles, spouse_id must be assigned to one of the partner roles
-- in the same meeting. One restriction per member.
create table spouse_restrictions (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null unique references team_members(id) on delete cascade,
  spouse_id uuid not null references team_members(id) on delete restrict,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  check (member_id <> spouse_id)
);
create table spouse_restriction_roles (
  restriction_id uuid not null references spouse_restrictions(id) on delete cascade,
  role_id uuid not null references roles(id) on delete cascade,
  primary key (restriction_id, role_id)
);
create table spouse_restriction_partner_roles (
  restriction_id uuid not null references spouse_restrictions(id) on delete cascade,
  role_id uuid not null references roles(id) on delete cascade,
  primary key (restriction_id, role_id)
);

-- ---------------------------------------------------------------------------
-- Absences
-- ---------------------------------------------------------------------------
create table absences (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references team_members(id) on delete cascade,
  kind text not null check (kind in ('single', 'range', 'recurring')),
  start_date date not null,
  end_date date,
  weekday smallint check (weekday between 0 and 6),
  interval_weeks smallint check (interval_weeks between 1 and 12),
  reason text,
  created_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  check (kind <> 'range' or end_date is not null),
  check (kind <> 'recurring' or (weekday is not null and interval_weeks is not null))
);
create index absences_member_idx on absences (member_id);
create index absences_dates_idx on absences (start_date, end_date);

-- ---------------------------------------------------------------------------
-- Meetings
-- ---------------------------------------------------------------------------
create table meeting_days (
  weekday smallint primary key check (weekday between 0 and 6),
  active boolean not null default true,
  start_time time not null default '19:00'
);
-- Default recurring meeting days: torsdag and søndag
insert into meeting_days (weekday, active, start_time) values (4, true, '19:00'), (0, true, '10:00');

create table schedules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  start_date date not null,
  end_date date not null,
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index schedules_range_idx on schedules (start_date, end_date);

create table meetings (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  start_time time not null,
  kind text not null check (kind in ('regular', 'extra')),
  -- For regular meetings: the date the recurring rule produced. Stays fixed
  -- when the meeting is moved, so the rule never recreates it.
  origin_date date,
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  title text,
  note text,
  locked boolean not null default false,
  schedule_id uuid references schedules(id) on delete set null,
  created_at timestamptz not null default now(),
  check (kind <> 'regular' or origin_date is not null)
);
create unique index meetings_regular_origin_unique on meetings (origin_date) where kind = 'regular';
create index meetings_date_idx on meetings (date);
create index meetings_schedule_idx on meetings (schedule_id);

-- Per-meeting override of role requirements (required_count 0 = not needed)
create table meeting_role_overrides (
  meeting_id uuid not null references meetings(id) on delete cascade,
  role_id uuid not null references roles(id) on delete cascade,
  required_count integer not null check (required_count between 0 and 20),
  primary key (meeting_id, role_id)
);

-- ---------------------------------------------------------------------------
-- Assignments
-- ---------------------------------------------------------------------------
create table assignments (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  role_id uuid not null references roles(id) on delete restrict,
  slot smallint not null default 0 check (slot between 0 and 19),
  member_id uuid references team_members(id) on delete restrict,
  locked boolean not null default false,
  source text not null default 'auto' check (source in ('auto', 'manual', 'duplicate')),
  -- Danish explanation when the slot could not be filled
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (meeting_id, role_id, slot)
);
create index assignments_member_idx on assignments (member_id);
create index assignments_role_idx on assignments (role_id);

-- ---------------------------------------------------------------------------
-- Settings & integrations
-- ---------------------------------------------------------------------------
create table app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table sheets_sync_log (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid references schedules(id) on delete set null,
  spreadsheet_id text not null,
  sheet_name text not null,
  content_hash text not null,
  rows integer not null,
  synced_at timestamptz not null default now()
);
create index sheets_sync_log_target_idx on sheets_sync_log (spreadsheet_id, sheet_name, synced_at desc);

-- The app talks to Postgres with a server-side connection string only.
-- Enable RLS without policies so the public anon/REST API can read nothing.
alter table roles enable row level security;
alter table role_weekdays enable row level security;
alter table role_compatibility enable row level security;
alter table role_partners enable row level security;
alter table team_members enable row level security;
alter table member_qualifications enable row level security;
alter table spouse_restrictions enable row level security;
alter table spouse_restriction_roles enable row level security;
alter table spouse_restriction_partner_roles enable row level security;
alter table absences enable row level security;
alter table meeting_days enable row level security;
alter table schedules enable row level security;
alter table meetings enable row level security;
alter table meeting_role_overrides enable row level security;
alter table assignments enable row level security;
alter table app_settings enable row level security;
alter table sheets_sync_log enable row level security;
