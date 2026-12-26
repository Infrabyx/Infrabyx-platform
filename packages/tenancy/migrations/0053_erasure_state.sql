-- What a guard of another module asks about an erasure (docs/phases/R1-deletion-plan.md; R1-D-672):
-- whether its purge has begun, whether this very transaction is one of its batches, and what it names.
-- All read under the caller's own tenant.
set lock_timeout = '5s';
set statement_timeout = '60s';

create function tenancy.erasure_started(p_erasure text) returns boolean
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select exists (select 1 from tenancy.erasure e where e.id = p_erasure and e.started_at is not null)
  $$;
revoke all on function tenancy.erasure_started(text) from public;
grant execute on function tenancy.erasure_started(text) to app_rw;

create function tenancy.erasure_in_batch(p_erasure text) returns boolean
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select coalesce(current_setting('app.action', true) = 'tenancy.erasure.batch', false)
       and exists (select 1 from tenancy.erasure e
                    where e.id = p_erasure and e.register_no is not null
                      and e.ended_at is null and e.held_at is null)
  $$;
revoke all on function tenancy.erasure_in_batch(text) from public;
grant execute on function tenancy.erasure_in_batch(text) to app_rw;

-- Null when there is no such erasure in this tenant.
create function tenancy.erasure_targets(p_erasure text) returns text[]
  language sql stable security invoker set search_path = pg_catalog
  as $$ select e.targets from tenancy.erasure e where e.id = p_erasure $$;
revoke all on function tenancy.erasure_targets(text) from public;
grant execute on function tenancy.erasure_targets(text) to app_rw;
