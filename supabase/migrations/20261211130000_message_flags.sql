-- Off-platform signals in buyer-seller chats: one row per message that tried
-- to move a sale off Oakmonte. Two sources (api.chat.messages.ts):
--   blocked = true   a contact detail contact-filter.ts refused (phone, email,
--                    link, handle, "WhatsApp me"); message_id is null, the
--                    message was never stored.
--   blocked = false  a sent message off-platform.ts flagged (pay_outside,
--                    contact_ask, move_off); message_id points at it.
--
-- Never holds message text: staff see counts per store (/staff/signals) and
-- whether an order followed, without reading anyone's conversation.
--
-- Service role only. RLS on with no policies, and no grants to anon or
-- authenticated: the browser can neither read nor write it.

create table if not exists public.message_flags (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  sender_id uuid not null,
  -- The store on the seller's side of the chat, if either member owns one.
  store_id uuid references public.stores (id) on delete set null,
  sender_role text not null check (sender_role in ('seller', 'buyer', 'unknown')),
  kind text not null check (
    kind in (
      'pay_outside', 'contact_ask', 'move_off',
      'blocked_phone', 'blocked_email', 'blocked_link', 'blocked_handle', 'blocked_app'
    )
  ),
  blocked boolean not null default false
);

create index if not exists message_flags_store_created_idx
  on public.message_flags (store_id, created_at desc);
create index if not exists message_flags_conversation_idx
  on public.message_flags (conversation_id);
create index if not exists message_flags_created_idx
  on public.message_flags (created_at desc);
create index if not exists message_flags_message_idx
  on public.message_flags (message_id);

alter table public.message_flags enable row level security;
revoke all on public.message_flags from anon, authenticated;
