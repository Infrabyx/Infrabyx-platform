-- @infrabyx/tenancy 0072: when the Operations Hub last answered (PR-124; R1-D-836). One line for the
-- product, in the platform's own workspace. Empty until a product runs `HubSilence`. Expand-only.
-- It changes no licence: a licence without an end counts until a newer signed one arrives.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.hub_contact (
  tenant_id     text        primary key check (tenant_id = 'tnt_platform'),
  watched_since timestamptz not null default now(),
  answered_at   timestamptz,
  told_at       timestamptz,
  check (told_at is null or told_at >= watched_since)
);
comment on table tenancy.hub_contact is
  'When the Operations Hub last answered, and when the product''s own staff were told that it does not (PR-124, R1-D-836).';
comment on column tenancy.hub_contact.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.hub_contact.watched_since is 'dataclass:INTERNAL';
comment on column tenancy.hub_contact.answered_at is 'dataclass:INTERNAL';
comment on column tenancy.hub_contact.told_at is 'dataclass:INTERNAL';

alter table tenancy.hub_contact enable row level security;
alter table tenancy.hub_contact force row level security;
create policy hub_contact_platform on tenancy.hub_contact for all to app_rw, app_ro
  using (tenant_id = current_setting('app.tenant_id', true)
         and coalesce(current_setting('app.scope', true), '') = 'platform')
  with check (tenant_id = current_setting('app.tenant_id', true)
         and coalesce(current_setting('app.scope', true), '') = 'platform');
revoke all on tenancy.hub_contact from public;
grant select on tenancy.hub_contact to app_rw, app_ro;
grant insert, update on tenancy.hub_contact to app_rw;

select tenancy.erasure_covers('shared', array['tenancy.hub_contact'], 'when the Operations Hub last answered, for the whole product');
