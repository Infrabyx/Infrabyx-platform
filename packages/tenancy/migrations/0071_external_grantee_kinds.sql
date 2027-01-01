-- @infrabyx/tenancy 0071: two more kinds of an outside reader (Finbyx PR-FBX-2004; R1-D-823): the auditor of
-- a co-lender or an investor, and an auditor of the provider. The same ceiling, approval and read-only
-- rules. Only wider, so every row passes and the previous version of the app runs on it unchanged.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.external_grant drop constraint external_grant_kind_check;
alter table tenancy.external_grant add constraint external_grant_kind_check
  check (kind in ('statutory_auditor', 'internal_auditor', 'is_auditor', 'rbi_inspector', 'sebi', 'irdai',
                  'nhb', 'nabard', 'ifsca', 'roc_inspector', 'rcs_inspector', 'crcs_inspector',
                  'secretarial_auditor', 'tax_auditor', 'concurrent_auditor', 'cooperative_auditor',
                  'co_lender_or_investor_auditor', 'provider_assurance')) not valid;
alter table tenancy.external_grant validate constraint external_grant_kind_check;
