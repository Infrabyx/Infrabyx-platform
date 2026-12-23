-- @infrabyx/config 0013: a table's saved layout may be `spacious` (PR-EQ-032; IPB-04-26, IPB-07-13;
-- R1-D-586). Widens one check; every stored row already meets it.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table config.table_layout drop constraint table_layout_density_check;
alter table config.table_layout add constraint table_layout_density_check
  check (density in ('compact', 'comfortable', 'spacious'));
