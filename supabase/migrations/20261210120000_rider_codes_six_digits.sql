-- Six-digit codes, tied to the rider's phone (Diadem, 2026-12-10: ten digits
-- was too long to read out at a door).
--
-- A 6-digit code can't find an order among every live order on its own, so the
-- rider's phone does the narrowing, the way a courier's rider app does:
--   - Collect: the seller's pickup PIN finds the order (still capped per
--     network by rider_code_tries) and ties it to that phone (rider_device,
--     a hash of a cookie the rider page sets).
--   - Deliver: the buyer's code is checked only against orders that phone
--     collected. A phone that collected nothing can't confirm anything.
--   - A seller handing it over themselves types the buyer's code on their own
--     order page, against that one order (attempts, capped in the app).
--
-- Codes only need to be unique among orders still waiting for delivery, so
-- the unique indexes become partial. The table had no rows when this ran.

drop index public.order_delivery_codes_code_key;
drop index public.order_delivery_codes_pickup_code_key;

alter table public.order_delivery_codes
  drop constraint order_delivery_codes_code_check,
  add constraint order_delivery_codes_code_check check (code ~ '^[0-9]{6}$'),
  drop constraint order_delivery_codes_pickup_code_check,
  add constraint order_delivery_codes_pickup_code_check check (pickup_code ~ '^[0-9]{6}$'),
  add column rider_device text;

create unique index order_delivery_codes_live_code_key
  on public.order_delivery_codes (code) where confirmed_at is null;
create unique index order_delivery_codes_live_pickup_code_key
  on public.order_delivery_codes (pickup_code) where confirmed_at is null;
create index order_delivery_codes_rider_device
  on public.order_delivery_codes (rider_device) where confirmed_at is null;
