-- Instagram auto-replies (Diadem, 2026-12-23): someone comments "price" on a
-- seller's Instagram post and gets the product's link in their DMs.
--
-- Server only: the seller reads and changes these through /api/store/instagram,
-- and Meta's webhook answers from them (lib/instagram-replies.server.ts).

create table if not exists public.instagram_auto_replies (
  store_id uuid primary key references public.stores(id) on delete cascade,
  -- The account it answers for. TEXT: these ids overflow a JSON number.
  instagram_user_id text not null,
  enabled boolean not null default false,
  keywords text[] not null default '{}',
  opening text not null default '',
  -- 'reconnect': Instagram stopped accepting the connection.
  problem text,
  updated_at timestamptz not null default now()
);
-- One Instagram account answers for one store at a time.
create unique index if not exists instagram_auto_replies_account_uniq
  on public.instagram_auto_replies (instagram_user_id) where enabled;

-- The products an Instagram post is selling. A post with none sends the
-- store's link.
create table if not exists public.instagram_post_products (
  store_id uuid not null references public.stores(id) on delete cascade,
  media_id text not null,
  product_id uuid not null references public.products(id) on delete cascade,
  position smallint not null default 0,
  primary key (store_id, media_id, product_id)
);
create index if not exists instagram_post_products_product_idx
  on public.instagram_post_products (product_id);

-- One row per comment answered, so a comment Meta delivers twice gets one
-- reply. Neither the comment nor who wrote it is kept: person_key is a hash.
create table if not exists public.instagram_reply_log (
  comment_id text primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  person_key text not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  reason text,
  created_at timestamptz not null default now()
);
-- One reply per person per post, unless it never reached them.
create unique index if not exists instagram_reply_log_person_uniq
  on public.instagram_reply_log (person_key) where status <> 'failed';
create index if not exists instagram_reply_log_store_idx
  on public.instagram_reply_log (store_id, created_at desc);

alter table public.instagram_auto_replies enable row level security;
alter table public.instagram_post_products enable row level security;
alter table public.instagram_reply_log enable row level security;
revoke all on public.instagram_auto_replies, public.instagram_post_products,
  public.instagram_reply_log from public, anon, authenticated;
grant select, insert, update, delete on public.instagram_auto_replies,
  public.instagram_post_products, public.instagram_reply_log to service_role;
