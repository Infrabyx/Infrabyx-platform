-- @infrabyx/tenancy 0050: the scope a decision was made in (Equator PR-EQ-056; R1-D-628). Expand-only.
-- The timers run a delayed request in platform scope only where every approval of it was given in
-- platform scope. The database writes the scope itself, from the transaction, so that a process that
-- knows nothing of the column records it as well. A decision made before is `tenant`: its request is
-- run by a person, as until now.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.approval_decision
  add column scope text not null default 'tenant' check (scope in ('tenant', 'platform'));
comment on column tenancy.approval_decision.scope is 'dataclass:INTERNAL';

create function tenancy.approval_decision_scope() returns trigger
  language plpgsql
  set search_path = pg_catalog, pg_temp
as $$
begin
  new.scope := case when current_setting('app.scope', true) = 'platform' then 'platform' else 'tenant' end;
  return new;
end;
$$;
alter function tenancy.approval_decision_scope() owner to app_migrate;
revoke all on function tenancy.approval_decision_scope() from public;
create trigger approval_decision_scope before insert on tenancy.approval_decision
  for each row execute function tenancy.approval_decision_scope();
