-- @infrabyx/tenancy 0066: the clean-up of sent envelopes, and the rule that every clean-up of messages
-- shares (Udofin PR-UDF-179; R1-D-806). Off: nothing is deleted until a worker runs the job, the
-- product's code and the platform setting `trust.cleanup.decisions` name the same decision, and the
-- tenant's report is 72 hours old. PostgreSQL holds the rule: nobody deletes earlier, whatever the code
-- does. Expand-only.
--   tenancy.cleanup_report   what was due when a clean-up first looked at a tenant, under which decision
--                            and with how many days. Another decision or another number of days writes it
--                            anew, and the 72 hours begin again.
--   tenancy.cleanup_before   what is older may go: the days of the report and 30 more (IPB-02-24). No
--                            report, or one that is not 72 hours old: nothing may go.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table tenancy.cleanup_report (
  tenant_id    text        not null,
  what         text        not null check (what in ('messages', 'outbox')),
  decision     text        not null check (length(decision) between 1 and 80),
  -- A year at least: the replay of events (Ecosystem Specification §3.4: 365 days for some) and rule 8(3)
  -- of the DPDP Rules, 2025.
  keep_days    integer     not null check (keep_days between 365 and 36500),
  due          integer     not null check (due >= 0),
  reported_at  timestamptz not null default now(),
  primary key (tenant_id, what)
);
comment on table tenancy.cleanup_report is 'What a clean-up found before its first deletion (PR-UDF-179, R1-D-806): counts only.';
comment on column tenancy.cleanup_report.tenant_id is 'dataclass:INTERNAL';
comment on column tenancy.cleanup_report.what is 'dataclass:INTERNAL';
comment on column tenancy.cleanup_report.decision is 'dataclass:INTERNAL';
comment on column tenancy.cleanup_report.keep_days is 'dataclass:INTERNAL';
comment on column tenancy.cleanup_report.due is 'dataclass:INTERNAL';
comment on column tenancy.cleanup_report.reported_at is 'dataclass:INTERNAL';
alter table tenancy.cleanup_report enable row level security;
alter table tenancy.cleanup_report force row level security;
create policy cleanup_report_tenant on tenancy.cleanup_report for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenancy.cleanup_report from public;
grant select, insert, update (decision, keep_days, due) on tenancy.cleanup_report to app_rw;
grant select on tenancy.cleanup_report to app_ro;

-- The 72 hours count from the report itself, whatever the writer says.
create function tenancy.cleanup_report_now() returns trigger
  language plpgsql set search_path = pg_catalog
  as $$
  begin
    new.reported_at := now();
    return new;
  end
  $$;
revoke all on function tenancy.cleanup_report_now() from public;
create trigger cleanup_report_now before insert or update on tenancy.cleanup_report
  for each row execute function tenancy.cleanup_report_now();

create function tenancy.cleanup_before(p_what text) returns timestamptz
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select coalesce((select now() - make_interval(days => r.keep_days + 30) from tenancy.cleanup_report r
                      where r.tenant_id = current_setting('app.tenant_id', true) and r.what = p_what
                        and r.reported_at <= now() - interval '72 hours'), '-infinity'::timestamptz)
  $$;
revoke all on function tenancy.cleanup_before(text) from public;
grant execute on function tenancy.cleanup_before(text) to app_rw, app_ro;

select tenancy.erasure_covers('erase', array['tenancy.cleanup_report']);

-- An outbox that a clean-up may empty: envelopes that were sent, and only by the rule above. An outbox
-- whose product lets the app delete from it already has a way of its own, and stays as it is.
create function tenancy.cleanup_outbox(p_schema text) returns void
  language plpgsql set search_path = pg_catalog
  as $$
  declare
    t regclass := to_regclass(format('%I.outbox', p_schema));
  begin
    if t is null then
      raise exception 'cleanup_outbox: %.outbox does not exist', p_schema using errcode = '42P01';
    end if;
    if has_table_privilege('app_rw', t, 'delete') then
      return;
    end if;
    execute format('create policy outbox_cleanup on %I.outbox as restrictive for delete to app_rw using (dispatched_at < (select tenancy.cleanup_before(''outbox'')))', p_schema);
    execute format('grant delete on %I.outbox to app_rw', p_schema);
  end
  $$;
revoke all on function tenancy.cleanup_outbox(text) from public;
grant execute on function tenancy.cleanup_outbox(text) to app_migrate;

-- Every outbox that the relay knows today; `register_outbox` does it for the ones that come later.
do $$
declare
  s text;
begin
  for s in select n.nspname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where c.relname = 'outbox' and c.relkind in ('r', 'p')
              and exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'outbox_relay_discover')
            order by 1 loop
    perform tenancy.cleanup_outbox(s);
  end loop;
end
$$;

-- The function of tenancy/0003 with one line more: the clean-up.
create or replace function tenancy.register_outbox(p_schema text) returns void
  language plpgsql set search_path = pg_catalog
  as $$
  declare
    t regclass;
    missing text;
  begin
    if p_schema !~ '^[a-z][a-z0-9_]*$' then
      raise exception 'register_outbox: invalid schema name %', p_schema using errcode = '22023';
    end if;
    t := to_regclass(format('%I.outbox', p_schema));
    if t is null then
      raise exception 'register_outbox: %.outbox does not exist', p_schema using errcode = '42P01';
    end if;
    select string_agg(c, ', ') into missing
      from unnest(array['id', 'tenant_id', 'type', 'envelope', 'created_at', 'dispatched_at', 'attempts']) as c
     where not exists (
       select 1 from pg_attribute a where a.attrelid = t and a.attname = c and not a.attisdropped
     );
    if missing is not null then
      raise exception 'register_outbox: %.outbox lacks %', p_schema, missing using errcode = '42703';
    end if;
    if not exists (select 1 from pg_class where oid = t and relrowsecurity and relforcerowsecurity) then
      raise exception 'register_outbox: %.outbox must have forced row-level security', p_schema
        using errcode = '42501';
    end if;
    execute format('grant usage on schema %I to svc_outbox_relay', p_schema);
    execute format(
      'grant select (id, tenant_id, type, envelope, created_at, dispatched_at, attempts), update (dispatched_at, attempts) on %I.outbox to svc_outbox_relay',
      p_schema);
    if not exists (
      select 1 from pg_policy where polrelid = t and polname = 'outbox_relay_discover'
    ) then
      execute format(
        'create policy outbox_relay_discover on %I.outbox for select to svc_outbox_relay using (current_setting(''app.scope'', true) = ''platform'')',
        p_schema);
      perform tenancy.cleanup_outbox(p_schema);
    end if;
  end
  $$;
