-- Delivery codes (delivery-code.ts, delivery-code.server.ts): every order gets
-- a 6-digit code only the buyer sees, and a rider link (/d/<rider_key>) that
-- whoever hands the order over -- the courier's rider or the seller -- opens to
-- type that code in. The right code marks the order delivered and pays the
-- seller.
--
-- A courier order also gets a 4-digit pickup PIN only the seller sees. The
-- seller gives it to the rider with the parcel (or writes it on it); the rider
-- enters it on the same link at collection, which records the pickup and opens
-- the delivery step.
--
-- Server-only, like payout_ledger: RLS on with no policies and no grants, so
-- only the service role reads or writes it. The code must never reach the
-- seller, or a seller could "deliver" an order they never handed over; the
-- pickup PIN never reaches the buyer.

create table public.order_delivery_codes (
  order_id uuid primary key references public.orders (id) on delete cascade,
  code text not null check (code ~ '^[0-9]{6}$'),
  rider_key text not null unique check (rider_key ~ '^[A-Za-z0-9_-]{22}$'),
  -- Every try counts, right or wrong; after five the link stops taking codes,
  -- so a 1-in-a-million code can't be guessed.
  attempts integer not null default 0 check (attempts >= 0),
  confirmed_at timestamptz,
  pickup_code text not null check (pickup_code ~ '^[0-9]{4}$'),
  pickup_attempts integer not null default 0 check (pickup_attempts >= 0),
  collected_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.order_delivery_codes enable row level security;
revoke all on public.order_delivery_codes from anon, authenticated;

-- A seller reads their store's orders through RLS ("seller reads store
-- orders"), and with them guest_token -- the key to the buyer's own order page,
-- which now shows the delivery code. The browser never selects from orders
-- (every order screen goes through a service-role api route), so narrowing the
-- read to named columns, without guest_token, breaks nothing. Writes stay as
-- they were: no write policy exists, so RLS refuses them anyway.
revoke select on public.orders from anon, authenticated;
grant select (
  id,
  buyer_id,
  guest_email,
  store_id,
  status,
  items_total_kobo,
  delivery_fee_kobo,
  platform_fee_kobo,
  total_kobo,
  delivery_method,
  ship_to,
  shipbubble_request_token,
  courier_service_code,
  courier_id,
  courier_name,
  shipbubble_order_id,
  tracking_url,
  decline_reason,
  created_at,
  updated_at,
  seller_delivery_kobo
) on public.orders to anon, authenticated;

-- Two more timeline events:
--   disputed -- the buyer reported a problem within 48 hours of the courier's
--               delivery; the payout waits for Oakmonte support.
--   released -- a held payout was paid: the buyer confirmed, the rider entered
--               the code, or the 48 hours passed.
alter table public.order_events drop constraint order_events_kind_check;
alter table public.order_events
  add constraint order_events_kind_check check (
    kind in (
      'shipped',
      'picked_up',
      'courier_cancelled',
      'delivered',
      'disputed',
      'released',
      'declined',
      'cancelled',
      'refund_started',
      'refund_manual'
    )
  );
