-- @infrabyx/tenancy 0065: files that were deleted already and whose period is over (LawDocs PR-LD-75;
-- R1-D-802). Off until a product gives `Erasures` the option `periodOver` and the platform setting names
-- the decision for it; every other erasure goes on as before. Expand-only.
--   * Two people of the platform's own staff ask and approve, in place of the workspace's people.
--   * For stored files alone. The waits, the messages, the 30 days, what stops an erasure and who may
--     cancel it are those of tenancy/0052 and 0063: nothing there is made smaller.
-- What PostgreSQL cannot check: that a file was deleted and that its period is over. The product answers
-- that in the transaction of every step.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.erasure
  add column period_over boolean not null default false,
  add constraint erasure_period_over check (not period_over or (kind = 'objects' and requested_via = 'platform'));
comment on column tenancy.erasure.period_over is 'dataclass:INTERNAL';

create function tenancy.erasure_period_over_approval() returns trigger
  language plpgsql security invoker set search_path = pg_catalog
  as $$
  begin
    if new.via <> 'platform' and exists (select 1 from tenancy.erasure e
         where e.id = new.erasure_id and e.tenant_id = new.tenant_id and e.period_over) then
      raise exception 'two people of the platform''s staff ask and approve because a period is over'
        using errcode = '42501', detail = 'staff_only';
    end if;
    return new;
  end
  $$;
revoke all on function tenancy.erasure_period_over_approval() from public;
create trigger erasure_period_over_approval before insert on tenancy.erasure_approval
  for each row execute function tenancy.erasure_period_over_approval();

-- The function of tenancy/0063 with one line more: a repetition is of the kind that the register holds.
create or replace function tenancy.erasure_repeats(n tenancy.erasure) returns boolean
  language plpgsql volatile security invoker set search_path = pg_catalog
  as $$
  declare
    r jsonb := tenancy.erasure_register_entry(n.register_no, n.id, n.tenant_id);
    v jsonb := r -> 'evidence';
  begin
    return coalesce(r is not null and tenancy.erasure_restoring()
      and tenancy.erasure_acts_as('platform', array['PLT_SECURITY_OFFICER'])
      and n.repeated and n.ended_at is null and n.held_at is null and n.started_at is not null
      and n.kind = r ->> 'kind' and n.product = r ->> 'product' and n.decision = r ->> 'decision'
      and to_jsonb(n.targets) = r -> 'targets' and n.cutoff = (r ->> 'cutoff')::timestamptz
      and n.requested_by = v #>> '{asked,by}' and n.started_by = v #>> '{started,by}'
      and n.opens_at = (v #>> '{closed,opens_at}')::timestamptz
      and n.closed_at = (v #>> '{closed,at}')::timestamptz and n.closed_at >= n.opens_at
      and n.purge_at = (v #>> '{closed,purge_at}')::timestamptz
      and (v #>> '{started,at}')::timestamptz >= greatest(n.purge_at, n.renewed_at)
      and n.stays_closed = coalesce((v ->> 'stays_closed')::boolean, false)
      and n.period_over = coalesce((v ->> 'period_over')::boolean, false)
      and n.round = coalesce((v ->> 'round')::integer, 1)
      and n.round_at is not distinct from (v ->> 'round_at')::timestamptz
      and n.renewed_at is not distinct from (v ->> 'renewed_at')::timestamptz
      and (n.round = 1 or n.renewed_at is not null)
      and n.checkers + (n.round > 1)::integer <= (select count(distinct a ->> 'by') from jsonb_array_elements(v -> 'approved') a
                          where n.round > 1 or (a ->> 'by' <> n.requested_by
                            and a ->> 'by' is distinct from v #>> '{asked,subject}')), false);
  end
  $$;
