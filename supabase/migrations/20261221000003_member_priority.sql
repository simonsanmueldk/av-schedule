alter table team_members add column if not exists priority text not null default 'normal' check (priority in ('low', 'normal', 'high'));
