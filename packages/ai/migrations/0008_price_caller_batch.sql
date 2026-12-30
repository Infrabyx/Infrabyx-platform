-- @infrabyx/ai 0008: the price of a model with its day, a caller of a run, and batches (PR-OH-52;
-- R1-D-787). Expand-only: every new column is empty until a product fills it, and an empty one means
-- what it meant before.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- The price record. The two older columns stay the price of one million tokens in and out; the
-- factors multiply every price of the model.
alter table ai.model
  add column price_as_of                  date,
  add column price_source_url             text,
  add column price_cache_read_per_mtok    numeric(12, 4) check (price_cache_read_per_mtok >= 0),
  add column price_cache_write_per_mtok   numeric(12, 4) check (price_cache_write_per_mtok >= 0),
  add column price_batch_factor           numeric(5, 4) check (price_batch_factor > 0 and price_batch_factor <= 1),
  add column price_long_above_tokens      integer check (price_long_above_tokens > 0),
  add column price_long_factor            numeric(6, 3) check (price_long_factor >= 1),
  add column batch_note                   text,
  add column refused_parameters           text[] not null default '{}'
    check (refused_parameters <@ array['temperature', 'stop', 'tool_choice']::text[]),
  add column effort_levels                text[] not null default '{}'
    check (effort_levels <@ array['low', 'medium', 'high', 'xhigh', 'max']::text[]),
  add column processing_regions           text[] not null default '{}',
  add constraint model_long_price_whole check ((price_long_above_tokens is null) = (price_long_factor is null));
comment on column ai.model.price_as_of is 'dataclass:INTERNAL';
comment on column ai.model.price_source_url is 'dataclass:INTERNAL';
comment on column ai.model.price_cache_read_per_mtok is 'dataclass:INTERNAL';
comment on column ai.model.price_cache_write_per_mtok is 'dataclass:INTERNAL';
comment on column ai.model.price_batch_factor is 'dataclass:INTERNAL';
comment on column ai.model.price_long_above_tokens is 'dataclass:INTERNAL';
comment on column ai.model.price_long_factor is 'dataclass:INTERNAL';
comment on column ai.model.batch_note is 'dataclass:INTERNAL';
comment on column ai.model.refused_parameters is 'dataclass:INTERNAL';
comment on column ai.model.effort_levels is 'dataclass:INTERNAL';
comment on column ai.model.processing_regions is 'dataclass:INTERNAL';

-- The caller of a run is a key of the product (a position of an agent), never a person's name. The
-- cost in millionths of the currency's major unit: a run of a cheap model costs less than one minor
-- unit, so a limit that added rounded amounts would never be reached.
alter table ai.run
  add column caller_key         text   check (caller_key ~ '^[a-z][a-z0-9_-]{0,63}$'),
  add column cost_micros        bigint check (cost_micros >= 0),
  add column cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  add column batch_id           text;
comment on column ai.run.caller_key is 'dataclass:INTERNAL';
comment on column ai.run.cost_micros is 'dataclass:INTERNAL';
comment on column ai.run.cache_write_tokens is 'dataclass:INTERNAL';
comment on column ai.run.batch_id is 'dataclass:INTERNAL';

-- A batch: what was asked for, never its text. The ids of the items are the ids of their runs, and
-- are all that the provider sees of us.
create table ai.batch (
  id                text        primary key check (id ~ '^aib_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id         text        not null,
  feature_key       text        not null,
  skill_key         text,
  caller_key        text        check (caller_key ~ '^[a-z][a-z0-9_-]{0,63}$'),
  principal_id      text        not null,
  principal_type    text        not null,
  data_class        text        not null check (data_class in ('PUBLIC', 'INTERNAL')),
  prompt_key        text        not null,
  prompt_version    text        not null,
  model_id          text        not null references ai.model (model_id),
  route_reason      text        not null,
  schema_sha256     text        check (schema_sha256 ~ '^[0-9a-f]{64}$'),
  provider_batch_id text,
  state             text        not null default 'SUBMITTING' check (state in ('SUBMITTING', 'SUBMITTED', 'COLLECTED', 'FAILED', 'GONE')),
  created_at        timestamptz not null default now(),
  collected_at      timestamptz,
  constraint batch_submitted_id check (state not in ('SUBMITTED', 'COLLECTED', 'GONE') or provider_batch_id is not null)
);
comment on column ai.batch.id is 'dataclass:INTERNAL';
comment on column ai.batch.tenant_id is 'dataclass:INTERNAL';
comment on column ai.batch.feature_key is 'dataclass:INTERNAL';
comment on column ai.batch.skill_key is 'dataclass:INTERNAL';
comment on column ai.batch.caller_key is 'dataclass:INTERNAL';
comment on column ai.batch.principal_id is 'dataclass:INTERNAL';
comment on column ai.batch.principal_type is 'dataclass:INTERNAL';
comment on column ai.batch.data_class is 'dataclass:INTERNAL';
comment on column ai.batch.prompt_key is 'dataclass:INTERNAL';
comment on column ai.batch.prompt_version is 'dataclass:INTERNAL';
comment on column ai.batch.model_id is 'dataclass:INTERNAL';
comment on column ai.batch.route_reason is 'dataclass:INTERNAL';
comment on column ai.batch.schema_sha256 is 'dataclass:INTERNAL';
comment on column ai.batch.provider_batch_id is 'dataclass:INTERNAL';
comment on column ai.batch.state is 'dataclass:INTERNAL';
comment on column ai.batch.created_at is 'dataclass:INTERNAL';
comment on column ai.batch.collected_at is 'dataclass:INTERNAL';
create index batch_tenant_idx on ai.batch (tenant_id, created_at);
alter table ai.batch enable row level security;
alter table ai.batch force row level security;
create policy batch_tenant on ai.batch for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on ai.batch to app_rw;
grant update (provider_batch_id, state, collected_at) on ai.batch to app_rw;
grant select on ai.batch to app_ro;

create table ai.batch_item (
  run_id        text        primary key check (run_id ~ '^run_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  batch_id      text        not null references ai.batch (id),
  tenant_id     text        not null,
  item_key      text        not null check (length(item_key) between 1 and 200),
  source_ids    text[]      not null default '{}',
  guard_flags   text[]      not null default '{}',
  est_tokens    integer     not null check (est_tokens >= 0),
  est_micros    bigint      check (est_micros >= 0),
  open          boolean     not null default true,
  created_at    timestamptz not null default now(),
  unique (batch_id, item_key)
);
comment on column ai.batch_item.run_id is 'dataclass:INTERNAL';
comment on column ai.batch_item.batch_id is 'dataclass:INTERNAL';
comment on column ai.batch_item.tenant_id is 'dataclass:INTERNAL';
comment on column ai.batch_item.item_key is 'dataclass:INTERNAL';
comment on column ai.batch_item.source_ids is 'dataclass:INTERNAL';
comment on column ai.batch_item.guard_flags is 'dataclass:INTERNAL';
comment on column ai.batch_item.est_tokens is 'dataclass:INTERNAL';
comment on column ai.batch_item.est_micros is 'dataclass:INTERNAL';
comment on column ai.batch_item.open is 'dataclass:INTERNAL';
comment on column ai.batch_item.created_at is 'dataclass:INTERNAL';
create index batch_item_tenant_idx on ai.batch_item (tenant_id, created_at);
alter table ai.batch_item enable row level security;
alter table ai.batch_item force row level security;
create policy batch_item_tenant on ai.batch_item for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on ai.batch_item to app_rw;
grant update (open) on ai.batch_item to app_rw;
grant select on ai.batch_item to app_ro;

select tenancy.erasure_covers('erase', array['ai.batch_item', 'ai.batch']);
