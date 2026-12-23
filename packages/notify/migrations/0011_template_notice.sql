-- @infrabyx/notify 0011: when the owner of a tenant's template was last told that it is refused at
-- delivery (R1-D-592). One row per class, channel and version, so that many refused messages
-- make one Work Inbox item a day and not one each. Expand-only; nothing to backfill.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table notify.template_notice (
  tenant_id     text        not null,
  class_id      text        not null check (class_id <> ''),
  channel       text        not null check (channel in ('email', 'sms', 'whatsapp')),
  -- The refused version, or 'none' where the resolver names none.
  template_ref  text        not null check (template_ref <> ''),
  noticed_at    timestamptz not null default now(),
  primary key (tenant_id, class_id, channel, template_ref)
);
comment on column notify.template_notice.tenant_id is 'dataclass:INTERNAL';
comment on column notify.template_notice.class_id is 'dataclass:INTERNAL';
comment on column notify.template_notice.channel is 'dataclass:INTERNAL';
comment on column notify.template_notice.template_ref is 'dataclass:INTERNAL';
comment on column notify.template_notice.noticed_at is 'dataclass:INTERNAL';
alter table notify.template_notice enable row level security;
alter table notify.template_notice force row level security;
create policy template_notice_tenant on notify.template_notice for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on notify.template_notice to app_rw;
grant select on notify.template_notice to app_ro;
