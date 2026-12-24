-- @infrabyx/tenancy 0048: the identity provider's own events of keys added and removed (owner answer
-- #347 (1); R1-D-594; `StaffKeys`). Expand-only. A key added and removed between two reads was never
-- announced, because the provider lists only the keys that are there.
--   * `staff_key_read.events_read_at`: up to when a person's events were read; null when they never were.
--     The next read starts from there, and `staffAccessReadiness` warns when events are not read.
-- A key known only from its events is a `tenancy.staff_key` row with `removed_at` set from the start.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.staff_key_read add column events_read_at timestamptz;
comment on column tenancy.staff_key_read.events_read_at is 'dataclass:INTERNAL';
grant update (events_read_at) on tenancy.staff_key_read to app_rw;
