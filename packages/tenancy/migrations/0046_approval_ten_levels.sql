-- @infrabyx/tenancy 0046: up to ten approval levels (Operations Hub PR-OH-22; R1-D-582).
--
-- `levels` holds 1 to 10 levels, `required_checkers` their sum, up to 30 (0023, 0040), and a decision
-- names its level, 1 to 10. Every row that passed before still passes. The file is one transaction,
-- so the table is locked while its rows are checked, for a short time.
set lock_timeout = '5s';
set statement_timeout = '600s';

alter table tenancy.approval_request drop constraint approval_request_levels_check;
alter table tenancy.approval_request add constraint approval_request_levels_check
  check (
    levels is null
    or (jsonb_typeof(levels) = 'array' and jsonb_array_length(levels) between 1 and 10)
  ) not valid;
alter table tenancy.approval_request validate constraint approval_request_levels_check;

alter table tenancy.approval_request drop constraint approval_request_required_checkers_check;
alter table tenancy.approval_request add constraint approval_request_required_checkers_check
  check (required_checkers between 1 and 30) not valid;
alter table tenancy.approval_request validate constraint approval_request_required_checkers_check;

alter table tenancy.approval_decision drop constraint approval_decision_level_check;
alter table tenancy.approval_decision add constraint approval_decision_level_check
  check (level is null or level between 1 and 10) not valid;
alter table tenancy.approval_decision validate constraint approval_decision_level_check;
