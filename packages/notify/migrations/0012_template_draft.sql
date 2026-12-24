-- @infrabyx/notify 0012: the draft of a tenant's notification template (Equator PR-EQ-040; R1-D-590).
-- One for each class, channel and locale, kept while somebody works on it and removed when it is
-- proposed or thrown away; it is never sent and never approved. Every change is in the audit ledger.
-- Expand-only: one new table.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- A revision is never used again, also after a draft is removed and another begun: an old page cannot
-- save over, propose or remove a draft it never showed.
create sequence notify.template_draft_revision as integer;
revoke all on sequence notify.template_draft_revision from public;
grant usage on sequence notify.template_draft_revision to app_rw;

create table notify.template_draft (
  tenant_id  text        not null check (tenant_id <> 'tnt_platform'),
  class_id   text        not null check (class_id ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$'),
  channel    text        not null check (channel in ('email', 'sms', 'whatsapp')),
  locale     text        not null check (locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  body       jsonb       not null check (jsonb_typeof(body) = 'object'),
  revision   integer     not null default nextval('notify.template_draft_revision') check (revision > 0),
  updated_by text        not null check (length(updated_by) between 1 and 200),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, class_id, channel, locale)
);
comment on column notify.template_draft.tenant_id is 'dataclass:INTERNAL';
comment on column notify.template_draft.class_id is 'dataclass:INTERNAL';
comment on column notify.template_draft.channel is 'dataclass:INTERNAL';
comment on column notify.template_draft.locale is 'dataclass:INTERNAL';
comment on column notify.template_draft.body is 'dataclass:INTERNAL';
comment on column notify.template_draft.revision is 'dataclass:INTERNAL';
comment on column notify.template_draft.updated_by is 'dataclass:INTERNAL';
comment on column notify.template_draft.updated_at is 'dataclass:INTERNAL';
alter table notify.template_draft enable row level security;
alter table notify.template_draft force row level security;
create policy template_draft_tenant on notify.template_draft for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update, delete on notify.template_draft to app_rw;
grant select on notify.template_draft to app_ro;
