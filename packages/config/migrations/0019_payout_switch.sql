-- @infrabyx/config 0019: two people release `kill.payouts` (owner, 31 Dec 2026, #412; R1-D-803; IPB-02-83).
-- One person still turns it on. Every other flag is as before. The row goes from true to anything else only
-- with an approved request that was made and decided after the switch was last turned on, so neither an old
-- approval nor an old request ends a new stop. `FlagAdmin` keeps this row for every flag provider. Expand-only.
set lock_timeout = '5s';
set statement_timeout = '60s';

create function config.flag_release_guard() returns trigger
  language plpgsql security invoker set search_path = pg_catalog, pg_temp
  as $$
  begin
    if tg_op = 'UPDATE' then
      if new.flag_key <> old.flag_key then
        raise exception 'flag_value: % keeps its key', old.flag_key using errcode = 'check_violation';
      end if;
      if old.value = 'true'::jsonb and new.value is distinct from 'true'::jsonb and not exists (
        select 1 from tenancy.approval_request a
         where a.action = 'flags.flag.release' and a.expired_at is null
           and a.created_at >= old.updated_at
           and (a.state = 'executed'
                or (a.state = 'approved' and (a.delay_until is null or a.delay_until <= now())))
           and a.payload ->> 'key' = new.flag_key and a.payload -> 'value' = new.value
           and (select count(*) from tenancy.approval_decision d
                 where d.request_id = a.id and d.decision = 'approve' and d.decided_at >= old.updated_at)
               >= a.required_checkers) then
        raise exception 'flag_value: two people release %', old.flag_key using errcode = 'check_violation';
      end if;
    end if;
    -- The moment of the change, not the start of its transaction: a release that ran in between is older.
    new.updated_at := clock_timestamp();
    return new;
  end
  $$;
revoke all on function config.flag_release_guard() from public;
create trigger flag_release_guard_insert before insert on config.flag_value
  for each row when (new.flag_key = 'kill.payouts') execute function config.flag_release_guard();
create trigger flag_release_guard_update before update on config.flag_value
  for each row when (old.flag_key = 'kill.payouts' or new.flag_key = 'kill.payouts')
  execute function config.flag_release_guard();
