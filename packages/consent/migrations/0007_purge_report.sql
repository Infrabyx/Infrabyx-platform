-- @infrabyx/consent 0007: the consent purge reports before its first delete (owner's answer to
-- OWNER-QUESTIONS #337 (2), 23 Dec 2026; R1-D-551). Expand-only. Before this release a batch could
-- fill with records that must stay, so due ones behind them were never deleted. The purge now picks
-- due records only. What waited is therefore counted once per tenant (`consent.purge_report`), and
-- nothing is deleted in that run. The deletion rules are unchanged (0002, 0004).
set lock_timeout = '5s';
set statement_timeout = '60s';

create table consent.purge_report (
  tenant_id    text        primary key,
  -- Consent records and status rows due at that moment; counts only.
  records      integer     not null check (records >= 0),
  subjects     integer     not null check (subjects >= 0),
  reported_at  timestamptz not null default now()
);
comment on column consent.purge_report.tenant_id is 'dataclass:INTERNAL';
comment on column consent.purge_report.records is 'dataclass:INTERNAL';
comment on column consent.purge_report.subjects is 'dataclass:INTERNAL';
comment on column consent.purge_report.reported_at is 'dataclass:INTERNAL';
alter table consent.purge_report enable row level security;
alter table consent.purge_report force row level security;
create policy purge_report_read on consent.purge_report for select
  using (tenant_id = current_setting('app.tenant_id', true));
create policy purge_report_insert on consent.purge_report for insert
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert on consent.purge_report to app_rw;
grant select on consent.purge_report to app_ro;
