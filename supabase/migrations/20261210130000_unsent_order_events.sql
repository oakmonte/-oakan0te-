-- Paid orders the seller hasn't sent (unsent-orders.ts). Oakmonte decides by
-- hand whether to refund them; two more timeline events support that:
--   refund_requested -- the buyer asked for their money back after waiting
--                       7 days; the order goes to the top of staff's list.
--   extended         -- staff gave the seller more time; the waiting clock
--                       (and the seller's reminders) start again from here.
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
      'refund_manual',
      'refund_requested',
      'extended'
    )
  );
