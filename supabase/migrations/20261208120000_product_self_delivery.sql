-- A seller can deliver a product themselves instead of Oakmonte booking a
-- courier (Diadem, 2026-12-08), at fees they set on the product: within their
-- state, state to state, and country to country (src/lib/product-delivery.ts).
-- A null fee means they don't deliver that far. Additive only: every existing
-- product stays on automatic delivery.

alter table public.products
  add column if not exists delivery_mode text not null default 'automatic'
    check (delivery_mode in ('automatic', 'self')),
  add column if not exists self_delivery_within_state_kobo integer
    check (self_delivery_within_state_kobo is null or self_delivery_within_state_kobo >= 0),
  add column if not exists self_delivery_state_to_state_kobo integer
    check (self_delivery_state_to_state_kobo is null or self_delivery_state_to_state_kobo >= 0),
  add column if not exists self_delivery_country_to_country_kobo integer
    check (
      self_delivery_country_to_country_kobo is null or self_delivery_country_to_country_kobo >= 0
    );

-- An order mixing both kinds: the courier carries the automatic pieces and the
-- seller the rest. delivery_fee_kobo is the whole charge; this is the seller's
-- part of it, paid out to them (self-delivery.ts sellerPayoutKobo). An order
-- the seller delivers entirely is delivery_method 'flat' as before, and its
-- whole delivery fee is theirs.
alter table public.orders
  add column if not exists seller_delivery_kobo integer not null default 0
    check (seller_delivery_kobo >= 0);

-- Which pieces of an order the seller delivers themselves.
alter table public.order_items
  add column if not exists self_delivered boolean not null default false;
