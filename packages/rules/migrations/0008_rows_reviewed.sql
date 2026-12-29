-- @infrabyx/rules 0008: which rows of a rule set are reviewed and released, for a product's own triggers, and
-- why a row does not count (LawDocs PR-LD-66; NN-07; R1-D-742). Expand-only:
--   * `rule_set_version.row_prints`: the fingerprint of each row that takes a review, written with the body.
--     Null on a version of an older release; the next review or publication of its rule set fills it.
--   * `rules.row_review_states`: why each of these rows counts or does not. The service asks it too.
--   * `rules.rows_held` and `rules.rows_reviewed`: the two functions that a product may call. They run as the
--     caller, so the row security of the tables applies. They name no reviewer.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table rules.rule_set_version add column row_prints jsonb;
comment on column rules.rule_set_version.row_prints is 'dataclass:INTERNAL';

create or replace function rules.version_guard() returns trigger
  language plpgsql
  set search_path = pg_catalog, pg_temp
as $$
begin
  if new.rule_set_id <> old.rule_set_id or new.version <> old.version or new.tenant_id <> old.tenant_id then
    raise exception 'rule set version identity is immutable' using errcode = 'P0001';
  end if;
  if old.state <> 'draft' and (new.body is distinct from old.body or new.digest <> old.digest) then
    raise exception 'rule set version body is immutable once it leaves draft' using errcode = 'P0001';
  end if;
  if old.state <> 'draft' and old.row_prints is not null and new.row_prints is distinct from old.row_prints then
    raise exception 'the fingerprints of a version stay with its body' using errcode = 'P0001';
  end if;
  if new.state <> old.state and not (
    (old.state = 'draft' and new.state = 'pending_approval')
    or (old.state = 'pending_approval' and new.state in ('published', 'draft'))
    or (old.state = 'published' and new.state = 'retired')
  ) then
    raise exception 'rule set version cannot move from % to %', old.state, new.state using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- `p_prints` is {row id: fingerprint, or null when it is not known}. `reviewed` counts; every other answer
-- does not: not_reviewed, waiting (entered, not released), changed (only another wording was reviewed),
-- expired (the last day comes before `p_day`), ended (a person ended it).
create function rules.row_review_states(p_rule_set_id text, p_prints jsonb, p_day date)
  returns table (row_id text, state text, review_id text, good_until date)
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select p.key,
           case when s.id is not null then 'reviewed'
                when l.state = 'released' then 'expired'
                when l.state is not null then l.state
                when exists (select 1 from rules.row_review o
                              where o.rule_set_id = p_rule_set_id and o.row_id = p.key) then 'changed'
                else 'not_reviewed' end,
           coalesce(s.id, l.id), coalesce(s.good_until, l.good_until)
      from jsonb_each_text(p_prints) p
      left join lateral (
        select r.id, r.good_until from rules.row_review r
         where r.rule_set_id = p_rule_set_id and r.row_id = p.key and r.fingerprint = p.value
           and r.state = 'released' and r.good_until >= p_day) s on true
      left join lateral (
        select r.id, r.state, r.good_until from rules.row_review r
         where r.rule_set_id = p_rule_set_id and r.row_id = p.key and r.fingerprint = p.value
         order by r.entered_at desc, r.id desc limit 1) l on true
  $$;
revoke all on function rules.row_review_states(text, jsonb, date) from public;
grant execute on function rules.row_review_states(text, jsonb, date) to app_rw, app_ro, app_migrate;

-- The rows of `p_rows` that do not count until `p_day` (the last day that must be covered; today in India when
-- it is null or has passed) in the version that is in force now, and why: as above, or no_rule_set (none of this
-- owner and key has a version in force), no_row (the version has no such row), no_review_asked (the row does not
-- ask for one, so nobody's word is on record). `p_owner` is the tenant that owns the rule set, or 'tnt_platform':
-- never looked for, so that a tenant's own table of the same key cannot stand in for the platform's.
create function rules.rows_held(p_owner text, p_key text, p_rows text[], p_day date default null)
  returns table (row_id text, why text, good_until date)
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    with v as (
      select x.rule_set_id, x.body, x.row_prints
        from rules.rule_set s join rules.rule_set_version x on x.rule_set_id = s.id
       where s.tenant_id = p_owner and s.key = p_key and s.purpose = 'decision'
         and x.state in ('published', 'retired')
         and x.effective_from <= now() and (x.effective_to is null or x.effective_to > now())
       order by x.version desc limit 1
    ), asked as (
      select distinct a.id from unnest(p_rows) a (id)
    ), found as (
      select a.id, v.rule_set_id, v.row_prints ->> a.id as print,
             (select r.value from jsonb_array_elements(v.body -> 'rows') r
               where r.value ->> 'id' = a.id limit 1) as line
        from asked a left join v on true
    )
    select f.id,
           case when f.rule_set_id is null then 'no_rule_set'
                when f.line is null then 'no_row'
                when (f.line -> 'review') is distinct from 'true'::jsonb then 'no_review_asked'
                else t.state end,
           t.good_until
      from found f
      left join lateral rules.row_review_states(
        f.rule_set_id, jsonb_build_object(coalesce(f.id, ''), f.print),
        greatest(p_day, (now() at time zone 'Asia/Kolkata')::date)) t on f.rule_set_id is not null
     where f.rule_set_id is null or f.line is null
        or (f.line -> 'review') is distinct from 'true'::jsonb or t.state is distinct from 'reviewed'
  $$;
revoke all on function rules.rows_held(text, text, text[], date) from public;
grant execute on function rules.rows_held(text, text, text[], date) to app_rw, app_ro, app_migrate;

-- Whether every named row counts until `p_day`. Never null; no row named is false.
create function rules.rows_reviewed(p_owner text, p_key text, p_rows text[], p_day date default null)
  returns boolean
  language sql stable set search_path = pg_catalog, pg_temp
  as $$
    select coalesce(cardinality(p_rows), 0) > 0
       and not exists (select 1 from rules.rows_held(p_owner, p_key, p_rows, p_day))
  $$;
revoke all on function rules.rows_reviewed(text, text, text[], date) from public;
grant execute on function rules.rows_reviewed(text, text, text[], date) to app_rw, app_ro, app_migrate;
