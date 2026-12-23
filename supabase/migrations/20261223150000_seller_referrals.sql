-- Sellers invite sellers and earn commission credit (Diadem, 2026-12-23).
--
-- Someone opens a store through another seller's link (referrals). When their
-- first order is delivered and paid out, the inviter gets credit
-- (commission_credits), and Oakmonte's commission on the inviter's own sales
-- comes out of that credit until it's used up. Credit is never cash.
--
-- Server only: the browser reads and claims through /api/referrals.

create table if not exists public.referrals (
  -- One inviter per person, ever.
  referred_user_id uuid primary key references auth.users(id) on delete cascade,
  referrer_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  -- When their first sale paid out, and the order that did it.
  earned_at timestamptz,
  order_id uuid references public.orders(id) on delete set null,
  constraint referrals_not_self check (referred_user_id <> referrer_user_id)
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_user_id);

create table if not exists public.commission_credits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Positive: earned by a referral. Negative: spent on one order's commission.
  amount_kobo integer not null check (amount_kobo <> 0),
  referred_user_id uuid unique,
  order_id uuid unique references public.orders(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint commission_credits_one_reason check (
    (amount_kobo > 0 and referred_user_id is not null and order_id is null)
    or (amount_kobo < 0 and order_id is not null and referred_user_id is null)
  )
);
create index if not exists commission_credits_user_idx on public.commission_credits (user_id);

-- What credit covered on this order: already inside the seller's payout.
alter table public.orders
  add column if not exists commission_credit_kobo integer not null default 0
    check (commission_credit_kobo >= 0);

alter table public.referrals enable row level security;
alter table public.commission_credits enable row level security;
revoke all on public.referrals, public.commission_credits from public, anon, authenticated;
grant select, insert, update, delete on public.referrals, public.commission_credits
  to service_role;

-- Spends the store owner's credit on one order's commission and returns how
-- much it covered. Asked twice for the same order, it answers the same and
-- spends once. The lock is per person, so two of their orders paying out
-- together can't both spend the last of it.
create or replace function public.spend_commission_credit(p_order uuid, p_commission_kobo integer)
returns integer
language plpgsql
set search_path to ''
as $$
declare
  v_owner uuid;
  v_status text;
  v_spent integer;
  v_balance bigint;
begin
  select s.owner_id, o.status into v_owner, v_status
    from public.orders o join public.stores s on s.id = o.store_id
    where o.id = p_order;
  if v_owner is null or v_status is distinct from 'delivered' then
    return 0;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('commission_credit:' || v_owner::text, 0));

  select -c.amount_kobo into v_spent from public.commission_credits c where c.order_id = p_order;
  if found then
    return v_spent;
  end if;

  select coalesce(sum(c.amount_kobo), 0) into v_balance
    from public.commission_credits c where c.user_id = v_owner;
  v_spent := least(v_balance, p_commission_kobo);
  if v_spent <= 0 then
    return 0;
  end if;
  insert into public.commission_credits (user_id, amount_kobo, order_id)
    values (v_owner, -v_spent, p_order);
  update public.orders set commission_credit_kobo = v_spent where id = p_order;
  return v_spent;
end;
$$;

-- Gives it back when that payout never went ahead (the order was refunded).
create or replace function public.return_commission_credit(p_order uuid)
returns void
language plpgsql
set search_path to ''
as $$
begin
  delete from public.commission_credits where order_id = p_order;
  update public.orders set commission_credit_kobo = 0
    where id = p_order and commission_credit_kobo <> 0;
end;
$$;

-- An order was paid out to its seller. If someone invited that seller and this
-- is the first time, the inviter earns the credit. Buying from the person you
-- invited doesn't count, nor does buying from yourself. Returns who earned it.
create or replace function public.award_referral(p_order uuid, p_amount_kobo integer)
returns uuid
language plpgsql
set search_path to ''
as $$
declare
  v_owner uuid;
  v_buyer uuid;
  v_referrer uuid;
begin
  select s.owner_id, o.buyer_id into v_owner, v_buyer
    from public.orders o join public.stores s on s.id = o.store_id
    where o.id = p_order and o.status = 'delivered';
  if v_owner is null then
    return null;
  end if;
  update public.referrals r
    set earned_at = now(), order_id = p_order
    where r.referred_user_id = v_owner
      and r.earned_at is null
      and v_buyer is distinct from r.referrer_user_id
      and v_buyer is distinct from r.referred_user_id
    returning r.referrer_user_id into v_referrer;
  if v_referrer is null then
    return null;
  end if;
  insert into public.commission_credits (user_id, amount_kobo, referred_user_id)
    values (v_referrer, p_amount_kobo, v_owner);
  return v_referrer;
end;
$$;

revoke all on function public.spend_commission_credit(uuid, integer) from public, anon, authenticated;
revoke all on function public.return_commission_credit(uuid) from public, anon, authenticated;
revoke all on function public.award_referral(uuid, integer) from public, anon, authenticated;
grant execute on function public.spend_commission_credit(uuid, integer) to service_role;
grant execute on function public.return_commission_credit(uuid) to service_role;
grant execute on function public.award_referral(uuid, integer) to service_role;
