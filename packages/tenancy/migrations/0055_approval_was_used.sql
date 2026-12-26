-- What a guard of another module asks about an approval (PR-FBX-104; R1-D-675): whether this very request
-- was approved by enough people and has been used, for this action and this thing. Read under the caller's
-- own tenant. Expand-only.
set lock_timeout = '5s';
set statement_timeout = '60s';

create function tenancy.approval_was_used(p_request text, p_action text, p_field text, p_value text)
  returns boolean
  language sql stable security invoker set search_path = pg_catalog
  as $$
    select exists (
      select 1 from tenancy.approval_request a
       where a.id = p_request and a.action = p_action and a.state = 'executed'
         and (select count(*) from tenancy.approval_decision d
               where d.request_id = a.id and d.decision = 'approve') >= a.required_checkers
         -- What the approvers saw. It is null only where a product seals it: then the code compares.
         and (a.payload is null or a.payload ->> p_field = p_value))
  $$;
revoke all on function tenancy.approval_was_used(text, text, text, text) from public;
grant execute on function tenancy.approval_was_used(text, text, text, text) to app_rw;
