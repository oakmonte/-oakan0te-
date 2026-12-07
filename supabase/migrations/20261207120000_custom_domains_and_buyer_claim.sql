-- 1. Custom domains: a seller's own domain (amaka.com) for their store.
--    Set only by the server (api.store.domain.ts) after it adds the domain to
--    the Vercel project; owners can update other store columns from the
--    browser, so a trigger keeps this one server-only. Public to read: it is
--    the store's public address.
alter table public.stores add column if not exists custom_domain text;

create unique index if not exists stores_custom_domain_key
  on public.stores (lower(custom_domain))
  where custom_domain is not null;

grant select (custom_domain) on public.stores to anon, authenticated;

create or replace function public.stores_custom_domain_server_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and (tg_op = 'INSERT' and new.custom_domain is not null
          or tg_op = 'UPDATE' and new.custom_domain is distinct from old.custom_domain) then
    raise exception 'custom_domain is set by the server';
  end if;
  return new;
end;
$$;

drop trigger if exists stores_custom_domain_server_only on public.stores;
create trigger stores_custom_domain_server_only
  before insert or update on public.stores
  for each row execute function public.stores_custom_domain_server_only();

-- 2. Buyer sign-in: when a store's anonymous buyer signs in with an email
--    code, what they did as the anonymous buyer moves to the account they
--    signed in to. Called by api.buyer.claim.ts with the service role only,
--    after it has checked both sessions.
create or replace function public.claim_anonymous_buyer(p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_from = p_to then
    return;
  end if;
  if not exists (select 1 from auth.users where id = p_from and is_anonymous) then
    raise exception 'not an anonymous buyer';
  end if;

  update public.orders set buyer_id = p_to where buyer_id = p_from;
  update public.offers set buyer_id = p_to where buyer_id = p_from;
  update public.buyer_addresses set user_id = p_to where user_id = p_from;
  -- Enquiry chats with sellers. A deleted message can't be updated (its
  -- trigger refuses); it stays as it is.
  update public.messages set sender_id = p_to
    where sender_id = p_from and deleted_at is null;
  update public.conversation_members m set user_id = p_to
    where m.user_id = p_from
      and not exists (
        select 1 from public.conversation_members o
        where o.conversation_id = m.conversation_id and o.user_id = p_to
      );
end;
$$;

revoke all on function public.claim_anonymous_buyer(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_anonymous_buyer(uuid, uuid) to service_role;
