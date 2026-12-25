-- NOT APPLIED YET. Order matters (POSTPONED 3.6): the import worker wrote
-- products.category_id and the live staff page read stores.shopify_shop_domain,
-- so both must be running the newer code before this runs.
--
-- products.category_id pointed at a categories table that no longer exists; the
-- category tree lives in src/lib/categories.ts. The four Shopify columns moved
-- to store_credentials. All five were empty in every row on 2026-12-25. The
-- check stops this rather than lose anything written since.
do $$
begin
  if exists (select 1 from public.products where category_id is not null)
     or exists (
       select 1 from public.stores
       where shopify_access_token is not null
          or shopify_shop_domain is not null
          or shopify_connected_at is not null
          or shopify_scopes is not null
     )
  then
    raise exception 'a column meant to be empty has data in it; look before dropping';
  end if;
end $$;

alter table public.products drop column if exists category_id;

alter table public.stores
  drop column if exists shopify_access_token,
  drop column if exists shopify_shop_domain,
  drop column if exists shopify_connected_at,
  drop column if exists shopify_scopes;
