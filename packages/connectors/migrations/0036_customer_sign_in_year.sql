-- infrabyx:no-transaction
-- @infrabyx/connectors 0036: two indexes for a product that keeps the record of a sign-in code for up to
-- 400 days (Udofin PR-UDF-181; the owner's yes of 31 December 2026; R1-D-816). No column and no rule changes.
--   ..._whole_idx  the rows that still hold what the check of the code needed (hashes, the provider's
--                  reference). `CustomerSignInRetention` takes that out 720 hours after the end at the
--                  latest, and must not read a year of finished rows to find them.
--   ..._user_idx   the codes of one account, for the erasure of that account.
-- Built concurrently so sign-ins continue. A failed build leaves an invalid index and this file
-- unrecorded, so a re-run first drops whatever is there.
set lock_timeout = '5s';
set statement_timeout = '3600s';
drop index concurrently if exists connectors.customer_otp_challenge_whole_idx;
create index concurrently customer_otp_challenge_whole_idx
  on connectors.customer_otp_challenge (tenant_id, expires_at, id)
  where (idp_ref - '{purpose,kind}'::text[]) <> '{}'::jsonb;
drop index concurrently if exists connectors.customer_otp_challenge_user_idx;
create index concurrently customer_otp_challenge_user_idx
  on connectors.customer_otp_challenge (tenant_id, user_id);
