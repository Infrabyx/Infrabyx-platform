-- infrabyx:no-transaction
-- @infrabyx/connectors 0023: the index for the rows `factor-hold:<account>` of 0022 (PR-LD-28, R1-D-636).
-- Built concurrently so sign-ins continue while it builds; partial, so ordinary challenges add nothing to
-- it. A failed concurrent build leaves an invalid index and this file unrecorded, so a re-run first drops
-- whatever is there and builds it again (`if not exists` alone would keep the invalid one).
set lock_timeout = '5s';
set statement_timeout = '3600s';
drop index concurrently if exists connectors.customer_otp_challenge_hold_idx;
create index concurrently customer_otp_challenge_hold_idx
  on connectors.customer_otp_challenge (tenant_id, user_id) where user_id like 'factor-hold:%';
