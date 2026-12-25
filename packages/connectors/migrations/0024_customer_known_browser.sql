-- @infrabyx/connectors 0024: a browser that signed out in the ordinary way stays known for a while
-- (Operations Hub PR-OH-40; OWNER-QUESTIONS #358, R1-D-632, R1-D-637). Expand-only: one new table under
-- forced RLS by tenant. It holds the thumbprint of the device's key, the account and the day of the
-- sign-out, and nothing else. A row goes when the key signs in again, 30 days after the sign-out at the
-- latest (`CustomerSignInRetention`), and at once when the person removes the device, signs out
-- everywhere or closes the account, and when the device is revoked for a security reason.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.customer_known_key (
  tenant_id      text        not null,
  user_id        text        not null check (length(user_id) between 1 and 200),
  jkt            text        not null check (jkt ~ '^[A-Za-z0-9_-]{43}$'),
  signed_out_at  timestamptz not null,
  primary key (tenant_id, user_id, jkt)
);
comment on column connectors.customer_known_key.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.customer_known_key.user_id is 'dataclass:CONFIDENTIAL';
comment on column connectors.customer_known_key.jkt is 'dataclass:INTERNAL';
comment on column connectors.customer_known_key.signed_out_at is 'dataclass:INTERNAL';
create index customer_known_key_age_idx on connectors.customer_known_key (tenant_id, signed_out_at);

alter table connectors.customer_known_key enable row level security;
alter table connectors.customer_known_key force row level security;
create policy customer_known_key_tenant on connectors.customer_known_key for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));

grant select, insert, delete on connectors.customer_known_key to app_rw;
grant update (signed_out_at) on connectors.customer_known_key to app_rw;
grant select on connectors.customer_known_key to app_ro;
