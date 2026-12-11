-- A seller's private price can now be for several pieces of one variant
-- ("3 at N25,000 each"). Checkout charges agreed_kobo per piece for exactly
-- this many (api.orders.ts). Existing offers, and every Make Offer a buyer
-- starts, stay at one.
alter table public.offers
  add column if not exists quantity integer not null default 1
  constraint offers_quantity_range check (quantity between 1 and 20);
