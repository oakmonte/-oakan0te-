-- One seller payout per order. payOutOrder checked for an existing row and
-- then inserted, with nothing atomic between: two releases racing (the
-- buyer's "received" twice, or racing the cron or the rider link) could both
-- insert, and each row is its own Paystack transfer reference, so the seller
-- would be paid twice. With this index the second insert fails (23505) and
-- payOutOrder treats that as already paid.
create unique index if not exists payout_ledger_one_seller_payout
  on public.payout_ledger (order_id)
  where kind = 'seller';
