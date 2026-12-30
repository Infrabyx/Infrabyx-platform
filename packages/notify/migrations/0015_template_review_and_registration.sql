-- @infrabyx/notify 0015: the legal review of a message text, and how far an SMS or WhatsApp text is with
-- its registration (Equator PR-EQ-1011; R1-D-793). Expand-only and empty until a product uses it.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- One row for each review; none is ever changed. `subject_id` is a version of `notify.tenant_template`
-- or a row of `notify.template_registration`.
create table notify.template_review (
  id              text        primary key check (id ~ '^ntv_[0-9A-HJKMNP-TV-Z]{26}$'),
  seq             bigint      generated always as identity,
  tenant_id       text        not null,
  subject_id      text        not null check (subject_id ~ '^nt[tr]_[0-9A-HJKMNP-TV-Z]{26}$'),
  content_digest  text        not null check (content_digest ~ '^[0-9a-f]{64}$'),
  outcome         text        not null check (outcome in ('clear', 'object')),
  note            text        check (length(note) between 1 and 2000),
  reviewed_by     text        not null,
  reviewed_at     timestamptz not null default now(),
  check (outcome = 'clear' or note is not null)
);
comment on column notify.template_review.id is 'dataclass:INTERNAL';
comment on column notify.template_review.tenant_id is 'dataclass:INTERNAL';
comment on column notify.template_review.subject_id is 'dataclass:INTERNAL';
comment on column notify.template_review.content_digest is 'dataclass:INTERNAL';
comment on column notify.template_review.outcome is 'dataclass:INTERNAL';
comment on column notify.template_review.note is 'dataclass:INTERNAL';
comment on column notify.template_review.reviewed_by is 'dataclass:INTERNAL';
comment on column notify.template_review.reviewed_at is 'dataclass:INTERNAL';
comment on column notify.template_review.seq is 'dataclass:INTERNAL';
create index template_review_subject_idx on notify.template_review (tenant_id, subject_id, seq);
alter table notify.template_review enable row level security;
alter table notify.template_review force row level security;
create policy template_review_tenant on notify.template_review for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on notify.template_review to app_rw;
grant select on notify.template_review to app_ro;

create table notify.template_registration (
  id               text        primary key check (id ~ '^ntr_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id        text        not null,
  channel          text        not null check (channel in ('sms', 'whatsapp')),
  locale           text        not null check (locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  label            text        not null check (length(label) between 1 and 120),
  body             text        not null check (length(body) between 1 and 2000),
  vars             jsonb       not null,
  classes          jsonb,
  category         text        check (category in ('utility', 'authentication', 'marketing')),
  state            text        not null default 'draft'
                               check (state in ('draft', 'submitted', 'registered', 'refused', 'withdrawn')),
  dlt_template_id  text        check (dlt_template_id ~ '^[0-9]{10,30}$'),
  sender_id        text        check (sender_id ~ '^[A-Z]{6}$'),
  dlt_entity_id    text        check (dlt_entity_id ~ '^[0-9]{19}$'),
  wa_name          text        check (wa_name ~ '^[a-z0-9_]+$' and length(wa_name) <= 512),
  wa_lang          text        check (wa_lang ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  content_digest   text        not null check (content_digest ~ '^[0-9a-f]{64}$'),
  reason           text        check (length(reason) between 1 and 500),
  created_by       text        not null,
  created_at       timestamptz not null default now(),
  state_by         text        not null,
  state_at         timestamptz not null default now(),
  constraint template_registration_category check ((channel = 'whatsapp') = (category is not null)),
  constraint template_registration_ids check (
    (channel = 'sms' and wa_name is null and wa_lang is null
      and (dlt_template_id is null) = (sender_id is null)
      and (dlt_template_id is null) = (dlt_entity_id is null))
    or (channel = 'whatsapp' and dlt_template_id is null and sender_id is null and dlt_entity_id is null
      and (wa_name is null) = (wa_lang is null))
  ),
  constraint template_registration_registered check (
    state <> 'registered' or dlt_template_id is not null or wa_name is not null
  ),
  constraint template_registration_reason check (state not in ('refused', 'withdrawn') or reason is not null)
);
comment on column notify.template_registration.id is 'dataclass:INTERNAL';
comment on column notify.template_registration.tenant_id is 'dataclass:INTERNAL';
comment on column notify.template_registration.channel is 'dataclass:INTERNAL';
comment on column notify.template_registration.locale is 'dataclass:INTERNAL';
comment on column notify.template_registration.label is 'dataclass:INTERNAL';
comment on column notify.template_registration.body is 'dataclass:INTERNAL';
comment on column notify.template_registration.vars is 'dataclass:INTERNAL';
comment on column notify.template_registration.classes is 'dataclass:INTERNAL';
comment on column notify.template_registration.category is 'dataclass:INTERNAL';
comment on column notify.template_registration.state is 'dataclass:INTERNAL';
comment on column notify.template_registration.dlt_template_id is 'dataclass:INTERNAL';
comment on column notify.template_registration.sender_id is 'dataclass:INTERNAL';
comment on column notify.template_registration.dlt_entity_id is 'dataclass:INTERNAL';
comment on column notify.template_registration.wa_name is 'dataclass:INTERNAL';
comment on column notify.template_registration.wa_lang is 'dataclass:INTERNAL';
comment on column notify.template_registration.content_digest is 'dataclass:INTERNAL';
comment on column notify.template_registration.reason is 'dataclass:INTERNAL';
comment on column notify.template_registration.created_by is 'dataclass:INTERNAL';
comment on column notify.template_registration.created_at is 'dataclass:INTERNAL';
comment on column notify.template_registration.state_by is 'dataclass:INTERNAL';
comment on column notify.template_registration.state_at is 'dataclass:INTERNAL';
create index template_registration_tenant_idx on notify.template_registration (tenant_id, created_at);
create unique index template_registration_sms_idx
  on notify.template_registration (tenant_id, dlt_template_id)
  where state = 'registered' and dlt_template_id is not null;
create unique index template_registration_whatsapp_idx
  on notify.template_registration (tenant_id, wa_name, wa_lang)
  where state = 'registered' and wa_name is not null;
alter table notify.template_registration enable row level security;
alter table notify.template_registration force row level security;
create policy template_registration_tenant on notify.template_registration for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on notify.template_registration to app_rw;
-- The text itself never changes.
grant update (state, state_by, state_at, reason, dlt_template_id, sender_id, dlt_entity_id, wa_name, wa_lang)
  on notify.template_registration to app_rw;
grant select on notify.template_registration to app_ro;

-- `notify/0004` counted to 512 in a pattern, and PostgreSQL counts to 255: every WhatsApp choice of a
-- tenant was refused with an error when it was stored. The same rule, in a form the database takes.
alter table notify.tenant_template drop constraint tenant_template_wa_name_check;
alter table notify.tenant_template add constraint tenant_template_wa_name_check
  check (wa_name ~ '^[a-z0-9_]+$' and length(wa_name) <= 512);

select tenancy.erasure_covers('erase', array['notify.template_review', 'notify.template_registration']);
