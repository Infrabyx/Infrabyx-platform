-- @infrabyx/connectors 0025: how long a request to reset the second factors is kept (owner answer
-- #363, 26 Dec 2026; R1-D-659). Expand-only: a delete right that did not exist, and its floor.
-- A request is deleted 90 days after its end by `CustomerSignInRetention`, and at once when the
-- account is closed or erased. Its end is `ended_at`, or `expires_at` for one nobody ended. Every
-- deletion is ledgered in the same transaction. PostgreSQL holds the 90 days, whatever the caller.
set lock_timeout = '5s';
set statement_timeout = '60s';

grant delete on connectors.customer_factor_reset to app_rw;
create policy customer_factor_reset_delete_retention on connectors.customer_factor_reset
  as restrictive for delete
  using (
    coalesce(ended_at, expires_at) < now() - interval '90 days'
    or current_setting('app.action', true) = 'identity.customer.factor.reset.forget'
  );
