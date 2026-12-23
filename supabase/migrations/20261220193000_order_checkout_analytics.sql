-- Correlate confirmed payments and deliveries with the buyer's checkout.
-- Only the order server can read or write this PostHog identifier.
create table public.order_checkout_analytics (
  order_id uuid primary key references public.orders (id) on delete cascade,
  distinct_id uuid not null
);

alter table public.order_checkout_analytics enable row level security;
revoke all on public.order_checkout_analytics from public, anon, authenticated;
grant select, insert on public.order_checkout_analytics to service_role;
