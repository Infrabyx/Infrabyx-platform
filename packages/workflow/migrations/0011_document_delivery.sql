-- @infrabyx/workflow 0011: delivering an archived document through NOTIFY by deep link (Finbyx
-- PR-FBX-69; batch 5 plan (c); owner answer #280, option (i); R1-D-452, R1-D-453). Expand-only: two
-- new tables. NOTIFY carries a deep link to the product's signed-in route, never a link to the file;
-- at the click the issuer checks access and presigns the archived copy for at most 300 seconds
-- (IPB-02-15). A delivery row keeps the class, the recipients' principal references (never an
-- address), NOTIFY's message id, the channels and the document's SHA-256; a presign row keeps each
-- presign's expiry and who asked. No column ever holds a presigned URL. Both tables are append-only:
-- a delivery moves once from 'pending' to 'sent', and nothing is deleted (no delete grant; triggers
-- refuse delete and truncate).
set lock_timeout = '5s';
set statement_timeout = '60s';

create table workflow.document_delivery (
  id                 text        primary key check (id ~ '^ddl_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id          text        not null,
  issue_id           text        not null references workflow.document_issue (id),
  idempotency_key    text        not null check (length(idempotency_key) between 8 and 200),
  class_id           text        not null check (class_id ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$'),
  recipient_refs     text[]      not null check (cardinality(recipient_refs) between 1 and 50),
  document_sha256    text        not null check (document_sha256 ~ '^[0-9a-f]{64}$'),
  state              text        not null check (state in ('pending', 'sent')),
  notify_message_id  text        check (length(notify_message_id) between 1 and 200),
  channels           text[]      check (cardinality(channels) between 0 and 8),
  created_by         text        not null check (length(created_by) between 1 and 200),
  created_at         timestamptz not null default now(),
  sent_at            timestamptz,
  constraint document_delivery_key unique (tenant_id, issue_id, idempotency_key),
  constraint document_delivery_sent check (
    (state = 'pending' and notify_message_id is null and sent_at is null)
    or (state = 'sent' and notify_message_id is not null and channels is not null and sent_at is not null)
  )
);
create index document_delivery_issue on workflow.document_delivery (tenant_id, issue_id, created_at);
comment on table workflow.document_delivery is 'One NOTIFY delivery of an archived document by deep link (PR-FBX-69; R1-D-453)';
comment on column workflow.document_delivery.id is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.tenant_id is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.issue_id is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.idempotency_key is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.class_id is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.recipient_refs is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.document_sha256 is 'dataclass:CONFIDENTIAL';
comment on column workflow.document_delivery.state is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.notify_message_id is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.channels is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.created_by is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.created_at is 'dataclass:INTERNAL';
comment on column workflow.document_delivery.sent_at is 'dataclass:INTERNAL';

create table workflow.document_delivery_presign (
  id            text        primary key check (id ~ '^dlp_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id     text        not null,
  delivery_id   text        not null references workflow.document_delivery (id),
  ttl_seconds   integer     not null check (ttl_seconds between 1 and 300),
  expires_at    timestamptz not null,
  presigned_by  text        not null check (length(presigned_by) between 1 and 200),
  created_at    timestamptz not null default now()
);
create index document_delivery_presign_delivery
  on workflow.document_delivery_presign (tenant_id, delivery_id, created_at);
comment on table workflow.document_delivery_presign is 'Each presign of a delivered document at the click: its expiry, never the URL (R1-D-453)';
comment on column workflow.document_delivery_presign.id is 'dataclass:INTERNAL';
comment on column workflow.document_delivery_presign.tenant_id is 'dataclass:INTERNAL';
comment on column workflow.document_delivery_presign.delivery_id is 'dataclass:INTERNAL';
comment on column workflow.document_delivery_presign.ttl_seconds is 'dataclass:INTERNAL';
comment on column workflow.document_delivery_presign.expires_at is 'dataclass:INTERNAL';
comment on column workflow.document_delivery_presign.presigned_by is 'dataclass:INTERNAL';
comment on column workflow.document_delivery_presign.created_at is 'dataclass:INTERNAL';

-- A delivery changes once, from 'pending' to 'sent', and only in NOTIFY's message id, the channels
-- and the time sent; nothing else ever changes, and no row is deleted.
create function workflow.document_delivery_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'a document delivery is never deleted' using errcode = 'check_violation';
  end if;
  if old.state <> 'pending' or new.state <> 'sent'
     or new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.issue_id is distinct from old.issue_id
     or new.idempotency_key is distinct from old.idempotency_key
     or new.class_id is distinct from old.class_id
     or new.recipient_refs is distinct from old.recipient_refs
     or new.document_sha256 is distinct from old.document_sha256
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'a document delivery only moves once from pending to sent'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger document_delivery_guard before update or delete on workflow.document_delivery
  for each row execute function workflow.document_delivery_guard();
create trigger document_delivery_no_truncate before truncate on workflow.document_delivery
  for each statement execute function workflow.document_delivery_guard();

create function workflow.document_delivery_presign_refuse() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  raise exception 'a presign record is append-only' using errcode = 'check_violation';
end $$;
create trigger document_delivery_presign_append_only
  before update or delete on workflow.document_delivery_presign
  for each row execute function workflow.document_delivery_presign_refuse();
create trigger document_delivery_presign_no_truncate
  before truncate on workflow.document_delivery_presign
  for each statement execute function workflow.document_delivery_presign_refuse();

alter table workflow.document_delivery enable row level security;
alter table workflow.document_delivery force row level security;
create policy document_delivery_tenant on workflow.document_delivery for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
alter table workflow.document_delivery_presign enable row level security;
alter table workflow.document_delivery_presign force row level security;
create policy document_delivery_presign_tenant on workflow.document_delivery_presign for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update on workflow.document_delivery to app_rw;
grant select on workflow.document_delivery to app_ro;
grant select, insert on workflow.document_delivery_presign to app_rw;
grant select on workflow.document_delivery_presign to app_ro;
