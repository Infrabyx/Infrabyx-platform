-- @infrabyx/connectors 0018: tickets for handing over a client secret (EquatorCl PR-EQ-025 (3),
-- R1-D-556). Expand-only: one new table under forced RLS by tenant. A row is one invitation to put
-- one secret into SECRETS. It never holds the secret, only where it goes (`secret_ref`), and only a
-- SHA-256 hash of the ticket's random part. `app_rw` may add a row and mark it claimed and stored,
-- once each; it may change nothing else and delete nothing.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.secret_handover (
  id           text        primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),
  tenant_id    text        not null,
  alias        text        not null check (alias ~ '^[a-z][a-z0-9-]{1,38}[a-z0-9]$'),
  ticket_hash  text        not null check (ticket_hash ~ '^[0-9a-f]{64}$'),
  secret_ref   text        not null check (secret_ref ~ '^secret://' and length(secret_ref) <= 700),
  created_by   text        not null check (length(created_by) between 1 and 200),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  claimed_at   timestamptz,
  stored_at    timestamptz,
  constraint secret_handover_window check (expires_at > created_at and expires_at <= created_at + interval '1 hour'),
  constraint secret_handover_order check (stored_at is null or claimed_at is not null)
);
comment on column connectors.secret_handover.id is 'dataclass:INTERNAL';
comment on column connectors.secret_handover.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.secret_handover.alias is 'dataclass:INTERNAL';
comment on column connectors.secret_handover.ticket_hash is 'dataclass:CONFIDENTIAL';
comment on column connectors.secret_handover.secret_ref is 'dataclass:INTERNAL';
comment on column connectors.secret_handover.created_by is 'dataclass:INTERNAL';
comment on column connectors.secret_handover.created_at is 'dataclass:INTERNAL';
comment on column connectors.secret_handover.expires_at is 'dataclass:INTERNAL';
comment on column connectors.secret_handover.claimed_at is 'dataclass:INTERNAL';
comment on column connectors.secret_handover.stored_at is 'dataclass:INTERNAL';
create index secret_handover_tenant_idx on connectors.secret_handover (tenant_id, created_at);

-- A claimed ticket stays claimed, and a stored one stays stored.
create function connectors.secret_handover_guard() returns trigger
  language plpgsql set search_path = pg_catalog as $$
begin
  if old.claimed_at is not null and new.claimed_at is distinct from old.claimed_at then
    raise exception 'this ticket was used' using errcode = '42501';
  end if;
  if old.stored_at is not null and new.stored_at is distinct from old.stored_at then
    raise exception 'this secret was stored' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger secret_handover_guard before update on connectors.secret_handover
  for each row execute function connectors.secret_handover_guard();

alter table connectors.secret_handover enable row level security;
alter table connectors.secret_handover force row level security;
create policy secret_handover_tenant on connectors.secret_handover for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));

grant select, insert, update (claimed_at, stored_at) on connectors.secret_handover to app_rw;
grant select on connectors.secret_handover to app_ro;
