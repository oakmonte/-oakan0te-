-- Account deletion must work for anyone who has bought or sold (Google Play
-- requires in-app deletion; it failed with a foreign-key error for every
-- account with an order).
--
-- Decided with Diadem 2026-12-04: orders and payout records are KEPT, for the
-- other party and for accounting; the deleted account's link to them is
-- cleared. api.account.delete.ts refuses a seller while an order is paid but
-- not delivered, or money is still owed to them, and cancels their unpaid
-- orders first.
--
-- Before: orders.buyer_id, orders.store_id, payout_ledger.store_id and
-- order_payments.confirmed_by were NO ACTION, so deleting the account failed;
-- drops.store_id was NO ACTION too, so a seller with a drop couldn't delete.

alter table public.orders
  drop constraint orders_buyer_id_fkey,
  add constraint orders_buyer_id_fkey
    foreign key (buyer_id) references auth.users(id) on delete set null;

alter table public.orders alter column store_id drop not null;
alter table public.orders
  drop constraint orders_store_id_fkey,
  add constraint orders_store_id_fkey
    foreign key (store_id) references public.stores(id) on delete set null;

alter table public.payout_ledger
  drop constraint payout_ledger_store_id_fkey,
  add constraint payout_ledger_store_id_fkey
    foreign key (store_id) references public.stores(id) on delete set null;

alter table public.order_payments
  drop constraint order_payments_confirmed_by_fkey,
  add constraint order_payments_confirmed_by_fkey
    foreign key (confirmed_by) references auth.users(id) on delete set null;

alter table public.drops
  drop constraint drops_store_id_fkey,
  add constraint drops_store_id_fkey
    foreign key (store_id) references public.stores(id) on delete cascade;
