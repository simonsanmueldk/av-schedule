alter table roles add column if not exists rotation text not null default 'weekly' check (rotation in ('weekly','meeting'));
update roles set rotation = 'meeting' where lower(name) like '%zoom%';
