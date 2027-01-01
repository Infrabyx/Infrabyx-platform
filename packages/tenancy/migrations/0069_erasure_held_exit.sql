-- @infrabyx/tenancy 0069: one more reason why an erasure is held, `exit` (Udofin PR-UDF-180; R1-D-822).
-- The check is only wider: every row of today passes it, and an older app works on.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.erasure drop constraint erasure_held_why_check;
alter table tenancy.erasure add constraint erasure_held_why_check
  check (held_why is null or held_why in ('hold', 'open_request', 'retention', 'exit', 'switched_off', 'unknown')) not valid;
alter table tenancy.erasure validate constraint erasure_held_why_check;
