-- @infrabyx/trust 0003: an incident at the provider, the tenants it affects and the notice to each
-- (Finbyx PR-FBX-111; IPB-01; IPB-07 §07.4.9; Ecosystem §6.15 `SecurityIncidentNotified`; R1-D-653).
-- Expand-only: five new tables. Every row is written once and stays as it is.
-- (1) `provider_incident`, `provider_incident_tenant` and `provider_incident_withdrawal` (a tenant
--     recorded by mistake) belong to the platform tenant. Only a platform context reads or writes
--     them, so no tenant learns whom else an incident affects.
-- (2) `provider_incident_draft` says that a notice was written for a tenant and which approval it
--     waits for. The text is only in that request, sealed. Both are the platform tenant's: the
--     affected tenant sees neither.
-- (3) `provider_incident_notice` belongs to the affected tenant. A row exists only after a second
--     person approved it. The platform tenant reads it too, for the operators' list and the clock:
--     the text is the provider's own.
set lock_timeout = '5s';
set statement_timeout = '60s';

create function trust.refuse_change() returns trigger language plpgsql
  set search_path = pg_catalog, pg_temp as $$
begin
  raise exception '%.% is written once', tg_table_schema, tg_table_name using errcode = '42501';
end
$$;
revoke all on function trust.refuse_change() from public;

create table trust.provider_incident (
  id           text        primary key check (id ~ '^pic_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id    text        not null default 'tnt_platform' check (tenant_id = 'tnt_platform'),
  detected_at  timestamptz not null,
  severity     text        not null check (severity in ('SEV1', 'SEV2', 'SEV3', 'SEV4')),
  class        text        not null check (class in ('DATA_BREACH', 'UNAUTHORISED_ACCESS', 'MALWARE', 'DENIAL_OF_SERVICE',
                                   'PHISHING', 'SERVICE_DISRUPTION', 'OTHER')),
  title        text        not null check (length(title) between 3 and 200),
  -- Set when a job found it, so that the same finding is entered once.
  source_key   text        unique check (source_key ~ '^[A-Za-z0-9_.:/-]{3,120}$'),
  recorded_by  text        not null check (length(recorded_by) between 1 and 255),
  recorded_at  timestamptz not null default clock_timestamp()
);
comment on column trust.provider_incident.id is 'dataclass:INTERNAL';
comment on column trust.provider_incident.tenant_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident.detected_at is 'dataclass:INTERNAL';
comment on column trust.provider_incident.severity is 'dataclass:INTERNAL';
comment on column trust.provider_incident.class is 'dataclass:INTERNAL';
comment on column trust.provider_incident.title is 'dataclass:CONFIDENTIAL';
comment on column trust.provider_incident.source_key is 'dataclass:INTERNAL';
comment on column trust.provider_incident.recorded_by is 'dataclass:INTERNAL';
comment on column trust.provider_incident.recorded_at is 'dataclass:INTERNAL';
create index provider_incident_detected_idx on trust.provider_incident (detected_at desc, id desc);

create table trust.provider_incident_tenant (
  id                  text        primary key check (id ~ '^pia_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id           text        not null default 'tnt_platform' check (tenant_id = 'tnt_platform'),
  incident_id         text        not null references trust.provider_incident (id),
  affected_tenant_id  text        not null check (affected_tenant_id ~ '^tnt_[0-9A-Za-z]{1,60}$' and affected_tenant_id <> 'tnt_platform'),
  recorded_by         text        not null check (length(recorded_by) between 1 and 255),
  recorded_at         timestamptz not null default clock_timestamp(),
  unique (incident_id, affected_tenant_id)
);
comment on column trust.provider_incident_tenant.id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_tenant.tenant_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_tenant.incident_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_tenant.affected_tenant_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_tenant.recorded_by is 'dataclass:INTERNAL';
comment on column trust.provider_incident_tenant.recorded_at is 'dataclass:INTERNAL';

create table trust.provider_incident_withdrawal (
  id                  text        primary key check (id ~ '^piw_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id           text        not null default 'tnt_platform' check (tenant_id = 'tnt_platform'),
  incident_id         text        not null,
  affected_tenant_id  text        not null,
  reason              text        not null check (length(reason) between 3 and 500),
  recorded_by         text        not null check (length(recorded_by) between 1 and 255),
  recorded_at         timestamptz not null default clock_timestamp(),
  unique (incident_id, affected_tenant_id),
  foreign key (incident_id, affected_tenant_id) references trust.provider_incident_tenant (incident_id, affected_tenant_id)
);
comment on column trust.provider_incident_withdrawal.id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_withdrawal.tenant_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_withdrawal.incident_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_withdrawal.affected_tenant_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_withdrawal.reason is 'dataclass:CONFIDENTIAL';
comment on column trust.provider_incident_withdrawal.recorded_by is 'dataclass:INTERNAL';
comment on column trust.provider_incident_withdrawal.recorded_at is 'dataclass:INTERNAL';

create table trust.provider_incident_draft (
  id                  text        primary key check (id ~ '^pid_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id           text        not null default 'tnt_platform' check (tenant_id = 'tnt_platform'),
  incident_id         text        not null,
  affected_tenant_id  text        not null,
  approval_id         text        not null unique check (length(approval_id) between 1 and 60),
  written_by          text        not null check (length(written_by) between 1 and 255),
  written_at          timestamptz not null default clock_timestamp(),
  foreign key (incident_id, affected_tenant_id) references trust.provider_incident_tenant (incident_id, affected_tenant_id)
);
comment on column trust.provider_incident_draft.id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_draft.tenant_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_draft.incident_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_draft.affected_tenant_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_draft.approval_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_draft.written_by is 'dataclass:INTERNAL';
comment on column trust.provider_incident_draft.written_at is 'dataclass:INTERNAL';
create index provider_incident_draft_idx on trust.provider_incident_draft (incident_id, affected_tenant_id);

create table trust.provider_incident_notice (
  id             text        primary key check (id ~ '^pnt_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id      text        not null,
  incident_id    text        not null check (incident_id ~ '^pic_'),
  seq            integer     not null check (seq >= 1),
  detected_at    timestamptz not null,
  due_at         timestamptz not null,
  notified_at    timestamptz not null,
  late           boolean     not null,
  severity       text        not null check (severity in ('SEV1', 'SEV2', 'SEV3', 'SEV4')),
  class          text        not null check (class in ('DATA_BREACH', 'UNAUTHORISED_ACCESS', 'MALWARE', 'DENIAL_OF_SERVICE',
                                   'PHISHING', 'SERVICE_DISRUPTION', 'OTHER')),
  status         text        not null check (status in ('OPEN', 'CONTAINED', 'RESOLVED', 'CLOSED')),
  affected_data  text[]      not null check (cardinality(affected_data) <= 32),
  known          text        not null check (length(known) between 10 and 4000),
  not_known      text        not null check (length(not_known) between 3 and 4000),
  opened         text[]      not null default '{}' check (cardinality(opened) <= 200),
  approval_id    text        not null check (length(approval_id) between 1 and 60),
  written_by     text        not null check (length(written_by) between 1 and 255),
  approved_by    text        not null check (length(approved_by) between 1 and 255),
  recorded_at    timestamptz not null default clock_timestamp(),
  unique (tenant_id, incident_id, seq),
  unique (tenant_id, approval_id),
  constraint provider_incident_notice_two_people check (written_by <> approved_by),
  constraint provider_incident_notice_due check (due_at = detected_at + interval '2 hours'),
  constraint provider_incident_notice_late check (late = (seq = 1 and notified_at > due_at))
);
comment on column trust.provider_incident_notice.id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.tenant_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.incident_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.seq is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.detected_at is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.due_at is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.notified_at is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.late is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.severity is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.class is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.status is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.affected_data is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.known is 'dataclass:CONFIDENTIAL';
comment on column trust.provider_incident_notice.not_known is 'dataclass:CONFIDENTIAL';
comment on column trust.provider_incident_notice.opened is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.approval_id is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.written_by is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.approved_by is 'dataclass:INTERNAL';
comment on column trust.provider_incident_notice.recorded_at is 'dataclass:INTERNAL';
create index provider_incident_notice_incident_idx on trust.provider_incident_notice (incident_id, tenant_id, seq desc);

alter table trust.provider_incident enable row level security;
alter table trust.provider_incident force row level security;
grant select, insert on trust.provider_incident to app_rw;
grant select on trust.provider_incident to app_ro;
create trigger provider_incident_once before update or delete on trust.provider_incident
  for each row execute function trust.refuse_change();
create trigger provider_incident_keep before truncate on trust.provider_incident
  for each statement execute function trust.refuse_change();
alter table trust.provider_incident_tenant enable row level security;
alter table trust.provider_incident_tenant force row level security;
grant select, insert on trust.provider_incident_tenant to app_rw;
grant select on trust.provider_incident_tenant to app_ro;
create trigger provider_incident_tenant_once before update or delete on trust.provider_incident_tenant
  for each row execute function trust.refuse_change();
create trigger provider_incident_tenant_keep before truncate on trust.provider_incident_tenant
  for each statement execute function trust.refuse_change();
alter table trust.provider_incident_withdrawal enable row level security;
alter table trust.provider_incident_withdrawal force row level security;
grant select, insert on trust.provider_incident_withdrawal to app_rw;
grant select on trust.provider_incident_withdrawal to app_ro;
create trigger provider_incident_withdrawal_once before update or delete on trust.provider_incident_withdrawal
  for each row execute function trust.refuse_change();
create trigger provider_incident_withdrawal_keep before truncate on trust.provider_incident_withdrawal
  for each statement execute function trust.refuse_change();
alter table trust.provider_incident_draft enable row level security;
alter table trust.provider_incident_draft force row level security;
grant select, insert on trust.provider_incident_draft to app_rw;
grant select on trust.provider_incident_draft to app_ro;
create trigger provider_incident_draft_once before update or delete on trust.provider_incident_draft
  for each row execute function trust.refuse_change();
create trigger provider_incident_draft_keep before truncate on trust.provider_incident_draft
  for each statement execute function trust.refuse_change();
alter table trust.provider_incident_notice enable row level security;
alter table trust.provider_incident_notice force row level security;
grant select, insert on trust.provider_incident_notice to app_rw;
grant select on trust.provider_incident_notice to app_ro;
create trigger provider_incident_notice_once before update or delete on trust.provider_incident_notice
  for each row execute function trust.refuse_change();
create trigger provider_incident_notice_keep before truncate on trust.provider_incident_notice
  for each statement execute function trust.refuse_change();
create policy provider_incident_read on trust.provider_incident for select
  using (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform');
create policy provider_incident_insert on trust.provider_incident for insert
  with check (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform');
create policy provider_incident_tenant_read on trust.provider_incident_tenant for select
  using (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform');
create policy provider_incident_tenant_insert on trust.provider_incident_tenant for insert
  with check (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform');
create policy provider_incident_withdrawal_read on trust.provider_incident_withdrawal for select
  using (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform');
create policy provider_incident_withdrawal_insert on trust.provider_incident_withdrawal for insert
  with check (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform');
create policy provider_incident_draft_read on trust.provider_incident_draft for select
  using (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform');
create policy provider_incident_draft_insert on trust.provider_incident_draft for insert
  with check (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform');
create policy provider_incident_notice_read on trust.provider_incident_notice for select
  using (tenant_id = current_setting('app.tenant_id', true)
         or (current_setting('app.tenant_id', true) = 'tnt_platform' and current_setting('app.scope', true) = 'platform'));
create policy provider_incident_notice_insert on trust.provider_incident_notice for insert
  with check (current_setting('app.scope', true) = 'platform' and tenant_id = current_setting('app.tenant_id', true));
