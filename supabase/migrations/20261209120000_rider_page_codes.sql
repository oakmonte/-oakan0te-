-- One rider page (oakmonte.store/rider) instead of a link per order (Diadem,
-- 2026-12-09). The rider picks Collect or Deliver and types a code; the code
-- alone finds the order. So codes grow to 10 digits, are unique across every
-- order, and wrong guesses are capped per network (rider_code_tries) instead
-- of per link. The table had no rows when this ran, so no old codes exist.

alter table public.order_delivery_codes
  drop constraint order_delivery_codes_code_check,
  add constraint order_delivery_codes_code_check check (code ~ '^[0-9]{10}$'),
  drop constraint order_delivery_codes_pickup_code_check,
  add constraint order_delivery_codes_pickup_code_check check (pickup_code ~ '^[0-9]{10}$');

-- The rider page looks orders up by code: no two orders may ever share one.
create unique index order_delivery_codes_code_key on public.order_delivery_codes (code);
create unique index order_delivery_codes_pickup_code_key
  on public.order_delivery_codes (pickup_code);

-- Wrong codes typed on the rider page, by a hash of the network address (never
-- the address itself). The page refuses more once too many land in an hour.
-- Server-only, like order_delivery_codes.
create table public.rider_code_tries (
  id bigint generated always as identity primary key,
  who text not null,
  at timestamptz not null default now()
);
create index rider_code_tries_who_at on public.rider_code_tries (who, at);

alter table public.rider_code_tries enable row level security;
revoke all on public.rider_code_tries from anon, authenticated;

-- Counts one try at the rider page before the code is looked up, atomically
-- per network: a burst of parallel guesses can't all slip under the cap the
-- way separate count-then-insert calls would. Returns the new try's id and the
-- wrong tries left after it, or no row when the network is already at the cap.
-- The caller deletes the try (rider_forget_try) when the code was right, so
-- only wrong codes count. Service role only.
create function public.rider_note_try(p_who text, p_cap integer)
returns table (try_id bigint, tries_left integer)
language plpgsql
security invoker
set search_path = public
as $$
declare
  recent integer;
begin
  perform pg_advisory_xact_lock(hashtext('rider:' || p_who));
  select count(*) into recent
    from public.rider_code_tries
    where who = p_who and at > now() - interval '1 hour';
  if recent >= p_cap then
    return;
  end if;
  return query
    insert into public.rider_code_tries (who) values (p_who)
    returning id, p_cap - recent - 1;
end;
$$;

create function public.rider_forget_try(p_id bigint)
returns void
language sql
security invoker
set search_path = public
as $$
  delete from public.rider_code_tries where id = p_id;
$$;

revoke all on function public.rider_note_try(text, integer) from public, anon, authenticated;
revoke all on function public.rider_forget_try(bigint) from public, anon, authenticated;
grant execute on function public.rider_note_try(text, integer) to service_role;
grant execute on function public.rider_forget_try(bigint) to service_role;
