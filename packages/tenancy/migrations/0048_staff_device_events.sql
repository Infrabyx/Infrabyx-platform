-- @infrabyx/tenancy 0048: the identity provider's own events of keys added and removed (owner answer
-- #347 (1); R1-D-594; `StaffKeys`). Expand-only. A key added and removed between two reads was never
-- announced, because the provider lists only the keys that are there.
--   * `staff_key_read.events_from`: where the next read of a person's events starts, an hour before the
--     last complete one, because an event can be stored late; null when they were never read. When it
--     lags behind the keys, `staffAccessReadiness` warns.
--   * `staff_key.event_id`: the provider's event of this key being added, so that each event accounts for
--     one key and each key for one event, also when a long read goes on in the next run.
-- A key known only from its events is a `tenancy.staff_key` row with `removed_at` set from the start.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.staff_key_read add column events_from timestamptz;
comment on column tenancy.staff_key_read.events_from is 'dataclass:INTERNAL';
alter table tenancy.staff_key add column event_id text check (length(event_id) between 1 and 255);
comment on column tenancy.staff_key.event_id is 'dataclass:INTERNAL';
grant update (event_id) on tenancy.staff_key to app_rw;
grant update (events_from) on tenancy.staff_key_read to app_rw;
