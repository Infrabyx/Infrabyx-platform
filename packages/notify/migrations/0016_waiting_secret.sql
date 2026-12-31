-- @infrabyx/notify 0016: the secret of a letter that waits to be sent (LawDocsComply LDC-97; R1-D-799).
-- A letter written in the caller's transaction (`enqueueSecretTo`) goes out later, so its link or code
-- has to wait somewhere. It waits here, sealed with FieldCrypto under the tenant's key and bound to
-- its delivery; `notify.notification.vars` holds `[redacted]` from the start. The row goes in the
-- transaction that settles the delivery, and at the latest when `expires_at` has passed.
-- Expand-only: nothing that exists is changed.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table notify.waiting_secret (
  delivery_id    text        primary key references notify.delivery (id),
  tenant_id      text        not null,
  secret_enc     bytea       not null,
  secret_key_id  text        not null,
  expires_at     timestamptz not null,
  created_at     timestamptz not null default now(),
  constraint waiting_secret_lifetime check (expires_at <= created_at + interval '31 days')
);
comment on column notify.waiting_secret.delivery_id is 'dataclass:INTERNAL';
comment on column notify.waiting_secret.tenant_id is 'dataclass:INTERNAL';
comment on column notify.waiting_secret.secret_enc is 'dataclass:SECRET';
comment on column notify.waiting_secret.secret_key_id is 'dataclass:INTERNAL';
comment on column notify.waiting_secret.expires_at is 'dataclass:INTERNAL';
comment on column notify.waiting_secret.created_at is 'dataclass:INTERNAL';
create index waiting_secret_expiry_idx on notify.waiting_secret (expires_at);
alter table notify.waiting_secret enable row level security;
alter table notify.waiting_secret force row level security;
create policy waiting_secret_read on notify.waiting_secret for select
  using (tenant_id = current_setting('app.tenant_id', true) or current_setting('app.scope', true) = 'platform');
create policy waiting_secret_insert on notify.waiting_secret for insert
  with check (tenant_id = current_setting('app.tenant_id', true));
create policy waiting_secret_delete on notify.waiting_secret for delete
  using (tenant_id = current_setting('app.tenant_id', true));
-- Never changed, only written and removed; the read-only role has no business here.
grant select, insert, delete on notify.waiting_secret to app_rw;
-- The dispatcher finds what has run out; it never sees the sealed value.
grant select (delivery_id, tenant_id, expires_at) on notify.waiting_secret to svc_notify_dispatch;

select tenancy.erasure_covers('erase', array['notify.waiting_secret']);
