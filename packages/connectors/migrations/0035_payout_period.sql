-- @infrabyx/connectors 0035: the record of a payout is kept 10 years (owner, 31 Dec 2026, #411; R1-D-803).
-- Only the reason that an erasure of a workspace gives for these tables; no row changes, and nothing here
-- deletes. The app role has no right to delete from them, so they also stay longer until a removal is built.
set lock_timeout = '5s';
set statement_timeout = '60s';

select tenancy.erasure_covers('stay', array['connectors.payout_record'],
  'kept 10 years: the record of money that was paid, and of who approved it; ids and an amount, no name and no account number');
select tenancy.erasure_covers('stay', array['connectors.payout_receiver'],
  'kept 10 years with the payouts: which account could be paid from when; a hash and the vendor''s numbers, no name and no account number');
select tenancy.erasure_covers('stay', array['connectors.payout_stop'],
  'kept 10 years with the payouts: who stopped them and who released them; ids of staff');
select tenancy.erasure_covers('stay', array['connectors.payout_comparison', 'connectors.payout_standing',
  'connectors.payout_line', 'connectors.payout_difference'],
  'kept 10 years with the payouts: what was compared and found; numbers and amounts, no name and no text of the statement');
