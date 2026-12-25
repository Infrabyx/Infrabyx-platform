-- @infrabyx/cms 0007: content that belongs to one tenant (Udofin PR-UDF-147; R1-D-642). Expand-only.
-- The website's items stay as they are: rows of `tnt_platform` that every tenant reads. A text that a
-- tenant writes for its own customers has a table of its own, so that no query of the public pages can
-- meet one. One row is one text of one item in one language, kept as it was written:
--   * waiting: another person of the tenant has yet to approve it; published: the one that is read;
--     returned: not approved; superseded: a later text took its place; retired: taken down.
-- The database holds what must never fail: a tenant sees its own rows only, nobody publishes what they
-- wrote themselves, a text never changes, and each has sources and a day on which it is looked at again.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table cms.tenant_content (
  id             text        primary key check (id ~ '^tcv_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  tenant_id      text        not null check (tenant_id <> 'tnt_platform'),
  item_id        text        not null check (item_id ~ '^tci_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  seq            integer     not null check (seq between 1 and 100000),
  kind           text        not null check (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  locale         text        not null check (locale ~ '^[a-z]{2}-[A-Z]{2}$'),
  title          text        not null check (length(btrim(title)) between 1 and 200),
  body           jsonb       not null check (jsonb_typeof(body) = 'array' and jsonb_array_length(body) between 1 and 500
                                             and pg_column_size(body) <= 262144),
  owner          text        not null check (length(btrim(owner)) between 2 and 120),
  sources        jsonb       not null check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) between 1 and 20
                                             and pg_column_size(sources) <= 32768),
  review_on      date        not null,
  digest         text        not null check (digest ~ '^[0-9a-f]{64}$'),
  state          text        not null default 'waiting'
                             check (state in ('waiting', 'published', 'returned', 'superseded', 'retired')),
  approval_id    text        check (length(approval_id) between 1 and 200),
  written_by     text        not null check (length(written_by) between 1 and 200),
  written_at     timestamptz not null default now(),
  published_by   text        check (length(published_by) between 1 and 200),
  published_at   timestamptz,
  ended_by       text        check (length(ended_by) between 1 and 200),
  ended_at       timestamptz,
  end_reason     text        check (length(btrim(end_reason)) between 3 and 500),
  unique (tenant_id, item_id, locale, seq),
  constraint tenant_content_two_people check (published_by is null or published_by <> written_by),
  constraint tenant_content_published check (
    (published_by is null) = (published_at is null)
    and (published_by is not null) = (state in ('published', 'superseded', 'retired'))
    and (published_by is null or approval_id is not null)),
  constraint tenant_content_ended check (
    (ended_at is not null) = (state in ('returned', 'superseded', 'retired'))
    and (ended_by is null) = (ended_at is null)
    and (state <> 'retired' or end_reason is not null)),
  -- Looser than the code by a day at each end: the tenant's own day is not the day in UTC.
  constraint tenant_content_review check (
    review_on >= (written_at at time zone 'UTC')::date
    and review_on <= (written_at at time zone 'UTC')::date + 367)
);
comment on table cms.tenant_content is
  'A text that belongs to one tenant, written by one of its people and published by another (PR-UDF-147)';
comment on column cms.tenant_content.id is 'dataclass:INTERNAL';
comment on column cms.tenant_content.tenant_id is 'dataclass:INTERNAL';
comment on column cms.tenant_content.item_id is 'dataclass:INTERNAL';
comment on column cms.tenant_content.seq is 'dataclass:INTERNAL';
comment on column cms.tenant_content.kind is 'dataclass:INTERNAL';
comment on column cms.tenant_content.locale is 'dataclass:INTERNAL';
comment on column cms.tenant_content.title is 'dataclass:INTERNAL';
comment on column cms.tenant_content.body is 'dataclass:INTERNAL';
comment on column cms.tenant_content.owner is 'dataclass:INTERNAL';
comment on column cms.tenant_content.sources is 'dataclass:INTERNAL';
comment on column cms.tenant_content.review_on is 'dataclass:INTERNAL';
comment on column cms.tenant_content.digest is 'dataclass:INTERNAL';
comment on column cms.tenant_content.state is 'dataclass:INTERNAL';
comment on column cms.tenant_content.approval_id is 'dataclass:INTERNAL';
comment on column cms.tenant_content.written_by is 'dataclass:INTERNAL';
comment on column cms.tenant_content.written_at is 'dataclass:INTERNAL';
comment on column cms.tenant_content.published_by is 'dataclass:INTERNAL';
comment on column cms.tenant_content.published_at is 'dataclass:INTERNAL';
comment on column cms.tenant_content.ended_by is 'dataclass:INTERNAL';
comment on column cms.tenant_content.ended_at is 'dataclass:INTERNAL';
comment on column cms.tenant_content.end_reason is 'dataclass:INTERNAL';
create unique index tenant_content_one_published on cms.tenant_content (tenant_id, item_id, locale)
  where state = 'published';
create unique index tenant_content_one_waiting on cms.tenant_content (tenant_id, item_id, locale)
  where state = 'waiting';
create index tenant_content_list on cms.tenant_content (tenant_id, kind, locale, state, item_id);

-- A text never changes; its state only moves forward, and who published it is written once.
create function cms.tenant_content_guard() returns trigger
  language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if (new.id, new.tenant_id, new.item_id, new.seq, new.kind, new.locale, new.title, new.body, new.owner,
      new.sources, new.review_on, new.digest, new.written_by, new.written_at)
     is distinct from
     (old.id, old.tenant_id, old.item_id, old.seq, old.kind, old.locale, old.title, old.body, old.owner,
      old.sources, old.review_on, old.digest, old.written_by, old.written_at)
     or (old.approval_id is not null and new.approval_id is distinct from old.approval_id)
     or (old.published_at is not null
         and (new.published_by, new.published_at) is distinct from (old.published_by, old.published_at)) then
    raise exception 'tenant content % never changes: write a new text', old.id
      using errcode = '42501', hint = 'tenant_content_immutable';
  end if;
  if not (old.state = new.state
          or (old.state = 'waiting' and new.state in ('published', 'returned'))
          or (old.state = 'published' and new.state in ('superseded', 'retired'))) then
    raise exception 'tenant content does not move from % to %', old.state, new.state
      using errcode = '42501', hint = 'tenant_content_state';
  end if;
  return new;
end
$$;
create trigger tenant_content_guard before update on cms.tenant_content
  for each row execute function cms.tenant_content_guard();

alter table cms.tenant_content enable row level security;
alter table cms.tenant_content force row level security;
create policy tenant_content_tenant on cms.tenant_content for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
-- No delete grant: deletion of a tenant's data is a decision of its own.
grant select, insert on cms.tenant_content to app_rw;
grant update (state, approval_id, published_by, published_at, ended_by, ended_at, end_reason)
  on cms.tenant_content to app_rw;
grant select on cms.tenant_content to app_ro;
