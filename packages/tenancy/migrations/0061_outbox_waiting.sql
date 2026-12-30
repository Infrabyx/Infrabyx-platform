-- Expand: growing pauses in the outbox relay (LawDocs PR-LD-68; R1-D-771). A message that could not be
-- delivered waits here for its next attempt; the schedule is the Specification's 72 hours (§3.4). The
-- relay writes it only where the product asked for it (`growingPauses`), so the table stays empty
-- elsewhere. A row goes when its message is delivered or parked (`tenancy.outbox_parked`).
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.outbox_waiting (
  tenant_id        text        not null,
  schema_name      text        not null check (schema_name ~ '^[a-z][a-z0-9_]*$'),
  event_id         text        not null check (length(event_id) between 1 and 128),
  next_attempt_at  timestamptz not null,
  primary key (tenant_id, schema_name, event_id)
);
comment on table tenancy.outbox_waiting is
  'When the relay tries an undelivered message again (PR-LD-68, R1-D-771).';
comment on column tenancy.outbox_waiting.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.outbox_waiting.schema_name is 'dataclass:INTERNAL';
comment on column tenancy.outbox_waiting.event_id is 'dataclass:INTERNAL';
comment on column tenancy.outbox_waiting.next_attempt_at is 'dataclass:INTERNAL';
-- The relay's discovery asks by schema and message, across tenants.
create index outbox_waiting_event_idx on tenancy.outbox_waiting (schema_name, event_id);

alter table tenancy.outbox_waiting enable row level security;
alter table tenancy.outbox_waiting force row level security;
create policy outbox_waiting_tenant on tenancy.outbox_waiting for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy outbox_waiting_relay_discover on tenancy.outbox_waiting for select to svc_outbox_relay
  using (current_setting('app.scope', true) = 'platform');

revoke all on tenancy.outbox_waiting from public;
grant select, insert, update (next_attempt_at), delete on tenancy.outbox_waiting to svc_outbox_relay;
grant select on tenancy.outbox_waiting to app_rw, app_ro;

select tenancy.erasure_covers('erase', array['tenancy.outbox_waiting']);
