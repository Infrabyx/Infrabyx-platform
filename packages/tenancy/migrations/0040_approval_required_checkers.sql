-- @infrabyx/tenancy 0040: a request may need as many checkers as its levels ask for (Operations Hub
-- PR-OH-16; R1-D-543). `required_checkers` holds the sum over the levels of 0023 (up to five levels
-- of three checkers), but the check of 0001 still ended at three, so a policy the engine accepts
-- could not be stored. Expand-only: the check is widened (every existing value still passes). The
-- file is one transaction, so the table is locked while its rows are checked, for a short time and never
-- longer than the statement timeout below. What an approval needs does not change.
set lock_timeout = '5s';
set statement_timeout = '600s';

alter table tenancy.approval_request drop constraint approval_request_required_checkers_check;
alter table tenancy.approval_request add constraint approval_request_required_checkers_check
  check (required_checkers between 1 and 15) not valid;
alter table tenancy.approval_request validate constraint approval_request_required_checkers_check;
