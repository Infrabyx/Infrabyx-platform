-- @infrabyx/tenancy 0047: a level decided by one legal entity's officer, and a delayed approval
-- that runs in its approver's name (Operations Hub PR-OH-22 and PR-OH-24;
-- R1-D-582, R1-D-583; plan docs/phases/R1-approval-entity-and-delay-plan.md).
--
--   * a decision at a level that names an entity (`entityRef`) is stored only when its checker is an
--     active user who holds one of the level's functions for exactly that entity, and is not the maker;
--   * `run_delayed_as` and the approver's columns say in whose name a delayed request runs, and
--     `run_stopped_at` that a check failed at that moment. Each is written once. Such a request is
--     marked executed only by an active user who is not its maker, never by a timer or a service.
--
-- Expand-only: nullable columns and two triggers; nothing changes for a request without them.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.approval_request
  add column run_delayed_as  text check (run_delayed_as = 'approver'),
  add column approved_by     text check (approved_by ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  add column approved_level  smallint check (approved_level between 1 and 10),
  add column approved_entity text check (approved_entity ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'),
  add column run_stopped_at  timestamptz,
  add column run_stop_reason text check (run_stop_reason in
    ('approver_unknown', 'approver_inactive', 'approver_role', 'approver_is_maker')),
  add constraint approval_request_run_stop check ((run_stopped_at is null) = (run_stop_reason is null));
comment on column tenancy.approval_request.run_delayed_as is 'dataclass:INTERNAL';
comment on column tenancy.approval_request.approved_by is 'dataclass:INTERNAL';
comment on column tenancy.approval_request.approved_level is 'dataclass:INTERNAL';
comment on column tenancy.approval_request.approved_entity is 'dataclass:INTERNAL';
comment on column tenancy.approval_request.run_stopped_at is 'dataclass:INTERNAL';
comment on column tenancy.approval_request.run_stop_reason is 'dataclass:INTERNAL';

-- The entity's own officer decides: read here, whatever the caller's context claims.
create function tenancy.approval_decision_entity_guard() returns trigger
  language plpgsql
  set search_path = pg_catalog, pg_temp
as $$
declare
  v_levels jsonb;
  v_level  jsonb;
begin
  select r.levels into v_levels from tenancy.approval_request r where r.id = new.request_id;
  if v_levels is null or not jsonb_path_exists(v_levels, '$[*].entityRef') then
    return new;
  end if;
  if new.level is null then
    raise exception 'a decision on approval request % needs its level', new.request_id using errcode = '42501';
  end if;
  v_level := v_levels -> (new.level - 1);
  if v_level is null or v_level ->> 'entityRef' is null then
    return new;
  end if;
  if not exists (
    select 1
      from tenancy."user" u
      join tenancy.function_assignment a on a.user_id = u.id
     where (u.id = new.checker_id or u.idp_subject = new.checker_id)
       and u.type = 'user' and u.status = 'active'
       and u.id <> new.maker_id and u.idp_subject <> new.maker_id
       and a.tenant_id = new.tenant_id and a.revoked_at is null
       and a.entity_ref = v_level ->> 'entityRef'
       and (v_level -> 'checkerRoles') ? a.function
  ) then
    raise exception 'level % of approval request % is decided by its own entity''s officer',
      new.level, new.request_id using errcode = '42501';
  end if;
  return new;
end;
$$;
alter function tenancy.approval_decision_entity_guard() owner to app_migrate;
revoke all on function tenancy.approval_decision_entity_guard() from public;
create trigger approval_decision_entity_guard before insert on tenancy.approval_decision
  for each row execute function tenancy.approval_decision_entity_guard();

-- Whose name a delayed request runs in, and that it was stopped, are written once; and a request
-- with either is marked executed by a person only.
create function tenancy.approval_run_guard() returns trigger
  language plpgsql
  set search_path = pg_catalog, pg_temp
as $$
begin
  if new.run_delayed_as is distinct from old.run_delayed_as then
    raise exception 'how approval request % runs is fixed when it is made', old.id using errcode = '42501';
  end if;
  if (new.approved_by, new.approved_level, new.approved_entity)
       is distinct from (old.approved_by, old.approved_level, old.approved_entity)
     and not (old.state = 'pending' and new.state = 'approved') then
    raise exception 'the approver of approval request % is written once', old.id using errcode = '42501';
  end if;
  if (new.run_stopped_at, new.run_stop_reason) is distinct from (old.run_stopped_at, old.run_stop_reason)
     and (old.run_stopped_at is not null or old.state <> 'approved' or new.state <> 'approved') then
    raise exception 'the stop of approval request % is written once', old.id using errcode = '42501';
  end if;
  if new.state = 'executed' and old.state <> 'executed'
     and (old.run_delayed_as is not null or old.run_stopped_at is not null)
     and not exists (
       select 1 from tenancy."user" u
        where (u.id = current_setting('app.actor_id', true)
               or u.idp_subject = current_setting('app.actor_id', true))
          and u.type = 'user' and u.status = 'active'
          and u.id <> old.maker_id and u.idp_subject <> old.maker_id
     ) then
    raise exception 'approval request % is run by a person who may check it', old.id using errcode = '42501';
  end if;
  return new;
end;
$$;
alter function tenancy.approval_run_guard() owner to app_migrate;
revoke all on function tenancy.approval_run_guard() from public;
create trigger approval_request_run_guard before update on tenancy.approval_request
  for each row execute function tenancy.approval_run_guard();
