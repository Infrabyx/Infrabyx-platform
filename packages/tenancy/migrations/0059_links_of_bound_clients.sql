-- Expand: a link may name a right that is more than reading (PR-FBX-940; R1-D-753), such as the answer to
-- a margin call. Which rights there are, and who may hold one, stays in the product's code; the two
-- people, the 90 days and the switch stay as they are.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table tenancy.product_link drop constraint product_link_machine_right_check;
alter table tenancy.product_link add constraint product_link_machine_right_check
  check (length(machine_right) <= 80
         and machine_right ~ '^[a-z][a-z_]*\.[a-z][a-z_]*:[a-z][a-z_]*(\.[a-z][a-z_]*)?$') not valid;
alter table tenancy.product_link validate constraint product_link_machine_right_check;
