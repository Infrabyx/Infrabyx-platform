-- @infrabyx/registers 0007: the version of a sealed lookup's root key may be the UUID of an AWS
-- Secrets Manager version (PR-FBX-110, R1-D-654), as well as the positive integer of Vault.
-- Expand-only: every version stored before passes the wider rule, so nothing is read again
-- (`not valid` still checks each new row).
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table registers.row_sealed drop constraint row_sealed_lookup_version_check;
alter table registers.row_sealed add constraint row_sealed_lookup_version_check
  check (lookup_version ~ '^([1-9][0-9]{0,5}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$') not valid;
