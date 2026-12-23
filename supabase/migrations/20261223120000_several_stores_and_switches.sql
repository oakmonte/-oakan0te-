-- Several stores per seller, places couriers can't find, and turning the feed
-- or messages off (Diadem, 2026-12-23). Additive only: the code already live
-- ignores every column here, and the defaults keep today's behaviour.

-- 1. Which store a post belongs to --------------------------------------------
-- Posts belonged to a person only, so a second store would have opened on the
-- first one's videos.
alter table public.posts
  add column if not exists store_id uuid references public.stores(id) on delete set null;

create index if not exists posts_store_id_created_at_idx
  on public.posts (store_id, created_at desc);

update public.posts p
  set store_id = (
    select s.id from public.stores s
    where s.owner_id = p.user_id
    order by s.created_at, s.id
    limit 1
  )
  where p.store_id is null;

-- A post that names no store goes to its author's oldest one (what every
-- caller written before this column means), and can never name a store its
-- author doesn't own. An update to null is left alone: that's the store being
-- deleted, and its videos must not move into another store.
create or replace function public.posts_set_store()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.store_id is null then
    if tg_op = 'INSERT' then
      select s.id into new.store_id from public.stores s
        where s.owner_id = new.user_id
        order by s.created_at, s.id
        limit 1;
    end if;
  elsif not exists (
    select 1 from public.stores s where s.id = new.store_id and s.owner_id = new.user_id
  ) then
    raise exception 'That store does not belong to this account' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.posts_set_store() from public, anon, authenticated;

drop trigger if exists posts_set_store on public.posts;
create trigger posts_set_store
  before insert or update of store_id, user_id on public.posts
  for each row execute function public.posts_set_store();

-- Someone who posted before they had a store: their first one takes those posts.
create or replace function public.stores_adopt_posts()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not exists (
    select 1 from public.stores s where s.owner_id = new.owner_id and s.id <> new.id
  ) then
    update public.posts set store_id = new.id
      where user_id = new.owner_id and store_id is null;
  end if;
  return null;
end;
$$;
revoke all on function public.stores_adopt_posts() from public, anon, authenticated;

drop trigger if exists stores_adopt_posts on public.stores;
create trigger stores_adopt_posts
  after insert on public.stores
  for each row execute function public.stores_adopt_posts();

-- 2. Pickup places couriers can't find ----------------------------------------
-- The seller keeps the address as they typed it, no courier is offered from
-- there, and they deliver at these prices (blank = they don't go that far).
alter table public.store_locations
  add column if not exists courier_off boolean not null default false,
  add column if not exists self_delivery_within_state_kobo integer
    check (self_delivery_within_state_kobo is null or self_delivery_within_state_kobo >= 0),
  add column if not exists self_delivery_state_to_state_kobo integer
    check (self_delivery_state_to_state_kobo is null or self_delivery_state_to_state_kobo >= 0),
  add column if not exists self_delivery_country_to_country_kobo integer
    check (
      self_delivery_country_to_country_kobo is null or self_delivery_country_to_country_kobo >= 0
    );

-- 3. Turning the feed or messages off on a store's website --------------------
alter table public.stores
  add column if not exists feed_enabled boolean not null default true,
  add column if not exists messages_enabled boolean not null default true;

-- stores is column-granted (20261009120000): the storefront reads both.
grant select (feed_enabled, messages_enabled) on public.stores to anon, authenticated;
