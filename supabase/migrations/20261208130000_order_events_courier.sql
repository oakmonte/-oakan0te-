-- Courier milestones on the order timeline, from Shipbubble's webhook
-- (api.shipbubble.webhook.ts, delivery-release.server.ts):
--   picked_up         -- the courier collected the parcel. A courier order's
--                        auto-release clock starts here, not at booking, so a
--                        seller who books and never hands it over isn't paid.
--   courier_cancelled -- the shipment was cancelled; the order went back to
--                        paid with its money still held.
-- Widens the kind check only. Additive: every existing row stays valid.

alter table public.order_events drop constraint order_events_kind_check;
alter table public.order_events
  add constraint order_events_kind_check check (
    kind in (
      'shipped',
      'picked_up',
      'courier_cancelled',
      'delivered',
      'declined',
      'cancelled',
      'refund_started',
      'refund_manual'
    )
  );
