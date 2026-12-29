-- @infrabyx/rules 0007: the review of one row of a decision table (LawDocs PR-LD-58; R1-D-710).
-- Expand-only: two new tables. A row that asks for it (`review: true`) answers only while a released
-- review stands for exactly that row (`fingerprint`) and its last day has not passed. One person
-- enters what the reviewer said; another releases it through the R4 action `rules.ruleset.publish`
-- (`approval_id` tells who); one person is enough to end it. Nothing here deletes a row. Who the reviewer
-- is stands in a table of its own, because every tenant reads the reviews of a platform rule set.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table rules.row_review (
  id             text        primary key check (id ~ '^rrv_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id      text        not null,
  rule_set_id    text        not null,
  row_id         text        not null check (row_id ~ '^[a-z0-9][a-z0-9_.-]*$'),
  fingerprint    text        not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  state          text        not null default 'waiting' check (state in ('waiting', 'released', 'ended')),
  reviewed_on    date        not null,
  good_until     date        not null,
  approval_id    text        not null unique,
  entered_by     text        not null,
  entered_at     timestamptz not null default now(),
  released_at    timestamptz,
  ended_by       text,
  ended_at       timestamptz,
  -- Null when a person ended it; otherwise the review that took its place.
  replaced_by    text,
  constraint row_review_tenant unique (id, tenant_id),
  -- A review always belongs to its rule set's tenant, so no tenant can review a platform row.
  constraint row_review_set foreign key (rule_set_id, tenant_id) references rules.rule_set (id, tenant_id),
  constraint row_review_days check (good_until >= reviewed_on and good_until <= reviewed_on + 366),
  constraint row_review_released check (
    (state <> 'released' or released_at is not null) and (state <> 'waiting' or released_at is null)
  ),
  constraint row_review_ended check (
    (state = 'ended') = (ended_at is not null) and (state = 'ended') = (ended_by is not null)
    and (state = 'ended' or replaced_by is null)
  )
);
comment on column rules.row_review.id is 'dataclass:INTERNAL';
comment on column rules.row_review.tenant_id is 'dataclass:INTERNAL';
comment on column rules.row_review.rule_set_id is 'dataclass:INTERNAL';
comment on column rules.row_review.row_id is 'dataclass:INTERNAL';
comment on column rules.row_review.fingerprint is 'dataclass:INTERNAL';
comment on column rules.row_review.state is 'dataclass:INTERNAL';
comment on column rules.row_review.reviewed_on is 'dataclass:INTERNAL';
comment on column rules.row_review.good_until is 'dataclass:INTERNAL';
comment on column rules.row_review.approval_id is 'dataclass:INTERNAL';
comment on column rules.row_review.entered_by is 'dataclass:INTERNAL';
comment on column rules.row_review.entered_at is 'dataclass:INTERNAL';
comment on column rules.row_review.released_at is 'dataclass:INTERNAL';
comment on column rules.row_review.ended_by is 'dataclass:INTERNAL';
comment on column rules.row_review.ended_at is 'dataclass:INTERNAL';
comment on column rules.row_review.replaced_by is 'dataclass:INTERNAL';
-- One review stands for one row as it is written; a new one ends the one before it.
create unique index row_review_one_released on rules.row_review (rule_set_id, row_id, fingerprint)
  where state = 'released';
create index row_review_set_idx on rules.row_review (rule_set_id, tenant_id, entered_at);

create function rules.row_review_guard() returns trigger
  language plpgsql
  set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.state <> 'waiting' then
      raise exception 'a row review starts as waiting' using errcode = 'P0001';
    end if;
    if new.reviewed_on > (now() at time zone 'Asia/Kolkata')::date then
      raise exception 'a row review was not made in the future' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if (to_jsonb(new) - array['state', 'released_at', 'ended_by', 'ended_at', 'replaced_by'])
     is distinct from
     (to_jsonb(old) - array['state', 'released_at', 'ended_by', 'ended_at', 'replaced_by']) then
    raise exception 'what a row review says never changes' using errcode = 'P0001';
  end if;
  if not ((old.state = 'waiting' and new.state in ('released', 'ended'))
          or (old.state = 'released' and new.state = 'ended')) then
    raise exception 'a row review cannot move from % to %', old.state, new.state using errcode = 'P0001';
  end if;
  if new.state = 'ended' and new.released_at is distinct from old.released_at then
    raise exception 'when a row review was released never changes' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
alter function rules.row_review_guard() owner to app_migrate;
revoke all on function rules.row_review_guard() from public;
create trigger row_review_guard before insert or update on rules.row_review
  for each row execute function rules.row_review_guard();

create table rules.row_reviewer (
  review_id      text        primary key,
  tenant_id      text        not null,
  reviewer       text        not null check (length(reviewer) between 3 and 200),
  qualification  text        not null check (length(qualification) between 3 and 200),
  enrolment      text        not null check (length(enrolment) between 3 and 60),
  kept_at        text        not null check (length(kept_at) between 3 and 500),
  end_reason     text        check (length(end_reason) between 3 and 500),
  constraint row_reviewer_review foreign key (review_id, tenant_id) references rules.row_review (id, tenant_id)
);
comment on column rules.row_reviewer.review_id is 'dataclass:INTERNAL';
comment on column rules.row_reviewer.tenant_id is 'dataclass:INTERNAL';
comment on column rules.row_reviewer.reviewer is 'dataclass:CONFIDENTIAL';
comment on column rules.row_reviewer.qualification is 'dataclass:CONFIDENTIAL';
comment on column rules.row_reviewer.enrolment is 'dataclass:CONFIDENTIAL';
comment on column rules.row_reviewer.kept_at is 'dataclass:CONFIDENTIAL';
comment on column rules.row_reviewer.end_reason is 'dataclass:CONFIDENTIAL';

alter table rules.row_review enable row level security;
alter table rules.row_review force row level security;
create policy row_review_read on rules.row_review for select
  using (tenant_id = current_setting('app.tenant_id', true) or tenant_id = 'tnt_platform');
create policy row_review_insert on rules.row_review for insert
  with check (
    tenant_id = current_setting('app.tenant_id', true)
    and (tenant_id <> 'tnt_platform' or current_setting('app.scope', true) = 'platform')
  );
create policy row_review_update on rules.row_review for update
  using (
    tenant_id = current_setting('app.tenant_id', true)
    and (tenant_id <> 'tnt_platform' or current_setting('app.scope', true) = 'platform')
  )
  with check (
    tenant_id = current_setting('app.tenant_id', true)
    and (tenant_id <> 'tnt_platform' or current_setting('app.scope', true) = 'platform')
  );
grant select, insert, update on rules.row_review to app_rw;
grant select on rules.row_review to app_ro;

-- The caller's own tenant alone, the platform's rows too. Only the reason of an ending is written later.
alter table rules.row_reviewer enable row level security;
alter table rules.row_reviewer force row level security;
create policy row_reviewer_tenant on rules.row_reviewer
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (
    tenant_id = current_setting('app.tenant_id', true)
    and (tenant_id <> 'tnt_platform' or current_setting('app.scope', true) = 'platform')
  );
grant select, insert, update (end_reason) on rules.row_reviewer to app_rw;
grant select on rules.row_reviewer to app_ro;

-- An erased workspace leaves none of them (PR-LD-20; tenancy/0054). Off, as for the other tables.
select tenancy.erasure_covers('erase', array['rules.row_reviewer', 'rules.row_review']);
