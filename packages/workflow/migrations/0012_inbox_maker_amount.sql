-- @infrabyx/workflow 0012: who raised a Work Inbox item and its amount, for the inbox's "From" and
-- "Amount" columns (FinbyxCl PR-FBX-994, R1-D-495). Expand-only: three nullable columns, empty on
-- every existing row. `maker_id` is a principal reference, never a name: a read resolves the display
-- name through the product's own lookup, so no name is stored here. `amount_minor` (minor units) and
-- `amount_currency` (ISO 4217) are set together or not at all.
set lock_timeout = '5s';
set statement_timeout = '60s';

alter table workflow.inbox_item add column maker_id text check (length(maker_id) between 1 and 200);
alter table workflow.inbox_item add column amount_minor bigint check (amount_minor >= 0);
alter table workflow.inbox_item add column amount_currency text check (amount_currency ~ '^[A-Z]{3}$');
alter table workflow.inbox_item add constraint inbox_item_amount_pair
  check ((amount_minor is null) = (amount_currency is null));
comment on column workflow.inbox_item.maker_id is 'dataclass:INTERNAL';
comment on column workflow.inbox_item.amount_minor is 'dataclass:CONFIDENTIAL';
comment on column workflow.inbox_item.amount_currency is 'dataclass:INTERNAL';
