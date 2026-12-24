-- @infrabyx/notify 0013: a mailbox as an intake (Operations Hub PR-OH-38; ADR-0021; R1-D-621; threat model
-- §3.335). Expand-only: two new tables and their grants.
--   * notify.mailbox_state: how far each mailbox has been read, and the message that fails at present.
--   * notify.mailbox_message: one row per message that was handed over or set aside, by the SHA-256 of
--     its bytes, so that no message is taken twice. Never changed. Nothing of the message is stored.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table notify.mailbox_state (
  tenant_id      text        not null,
  mailbox        text        not null check (mailbox ~ '^[a-z][a-z0-9_-]{0,39}$'),
  position       text        check (length(position) between 1 and 2000),
  failed_sha256  text        check (failed_sha256 ~ '^[0-9a-f]{64}$'),
  failures       integer     not null default 0 check (failures >= 0),
  failed_since   timestamptz,
  updated_at     timestamptz not null default now(),
  primary key (tenant_id, mailbox)
);
comment on column notify.mailbox_state.tenant_id is 'dataclass:INTERNAL';
comment on column notify.mailbox_state.mailbox is 'dataclass:INTERNAL';
comment on column notify.mailbox_state.position is 'dataclass:INTERNAL';
comment on column notify.mailbox_state.failed_sha256 is 'dataclass:INTERNAL';
comment on column notify.mailbox_state.failures is 'dataclass:INTERNAL';
comment on column notify.mailbox_state.failed_since is 'dataclass:INTERNAL';
comment on column notify.mailbox_state.updated_at is 'dataclass:INTERNAL';
alter table notify.mailbox_state enable row level security;
alter table notify.mailbox_state force row level security;
create policy mailbox_state_tenant on notify.mailbox_state for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on notify.mailbox_state to app_rw;
grant update (position, failed_sha256, failures, failed_since, updated_at) on notify.mailbox_state to app_rw;
grant select on notify.mailbox_state to app_ro;

create table notify.mailbox_message (
  id           text        primary key check (id ~ '^mbx_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id    text        not null,
  mailbox      text        not null check (mailbox ~ '^[a-z][a-z0-9_-]{0,39}$'),
  sha256       text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  outcome      text        not null check (outcome in ('TAKEN', 'SET_ASIDE')),
  reason       text        check (reason ~ '^[a-z_]{2,20}$'),
  bytes        bigint      not null check (bytes >= 0),
  received_at  timestamptz not null,
  created_at   timestamptz not null default now(),
  constraint mailbox_message_once unique (tenant_id, mailbox, sha256),
  constraint mailbox_message_reason check ((outcome = 'SET_ASIDE') = (reason is not null))
);
comment on column notify.mailbox_message.id is 'dataclass:INTERNAL';
comment on column notify.mailbox_message.tenant_id is 'dataclass:INTERNAL';
comment on column notify.mailbox_message.mailbox is 'dataclass:INTERNAL';
comment on column notify.mailbox_message.sha256 is 'dataclass:INTERNAL';
comment on column notify.mailbox_message.outcome is 'dataclass:INTERNAL';
comment on column notify.mailbox_message.reason is 'dataclass:INTERNAL';
comment on column notify.mailbox_message.bytes is 'dataclass:INTERNAL';
comment on column notify.mailbox_message.received_at is 'dataclass:INTERNAL';
comment on column notify.mailbox_message.created_at is 'dataclass:INTERNAL';
create index mailbox_message_outcome_idx on notify.mailbox_message (tenant_id, mailbox, outcome, received_at);
alter table notify.mailbox_message enable row level security;
alter table notify.mailbox_message force row level security;
create policy mailbox_message_tenant on notify.mailbox_message for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on notify.mailbox_message to app_rw;
grant select on notify.mailbox_message to app_ro;
