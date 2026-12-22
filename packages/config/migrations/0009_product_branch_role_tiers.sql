-- @infrabyx/config 0009: the PRODUCT, BRANCH and ROLE setting tiers between ENTITY and UNIT (Finbyx
-- PR-FBX-15 part (1), plan §7; owner answer #320; R1-D-525). PRODUCT is a lender's product code,
-- BRANCH a branch of the entity, ROLE one of a person's roles; each belongs to one tenant like an
-- ENTITY row. Expand-only: the tier checks of the value, change and version tables admit the three,
-- and their scope rules require `tenant_id` and `scope_id` for them. No existing row changes; RLS is
-- unchanged (the rows follow app.tenant_id). A key opts in per tier in settings-tree.yaml.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table config.setting_value drop constraint setting_value_tier_check;
alter table config.setting_value add constraint setting_value_tier_check
  check (tier in ('PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT',
                  'USER'));
alter table config.setting_value drop constraint setting_value_scope;
alter table config.setting_value add constraint setting_value_scope check (
  (tier = 'PLATFORM' and scope_id is null and tenant_id is null)
  or (tier in ('PLAN', 'BRAND') and scope_id is not null and tenant_id is null)
  or (tier in ('TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT', 'USER')
      and scope_id is not null and tenant_id is not null)
);

alter table config.setting_change drop constraint setting_change_tier_check;
alter table config.setting_change add constraint setting_change_tier_check
  check (tier in ('PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT',
                  'USER'));
alter table config.setting_change drop constraint setting_change_scope;
alter table config.setting_change add constraint setting_change_scope check (
  (tier = 'PLATFORM' and scope_id is null and tenant_id is null)
  or (tier in ('PLAN', 'BRAND') and scope_id is not null and tenant_id is null)
  or (tier in ('TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT', 'USER')
      and scope_id is not null and tenant_id is not null)
);

alter table config.setting_version drop constraint setting_version_tier_check;
alter table config.setting_version add constraint setting_version_tier_check
  check (tier in ('PLATFORM', 'PLAN', 'BRAND', 'TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT',
                  'USER'));
alter table config.setting_version drop constraint setting_version_scope;
alter table config.setting_version add constraint setting_version_scope check (
  (tier = 'PLATFORM' and scope_id is null and tenant_id is null)
  or (tier in ('PLAN', 'BRAND') and scope_id is not null and tenant_id is null)
  or (tier in ('TENANT', 'ENTITY', 'PRODUCT', 'BRANCH', 'ROLE', 'UNIT', 'USER')
      and scope_id is not null and tenant_id is not null)
);
