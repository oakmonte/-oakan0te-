-- Phones that receive push notifications from the Android/iOS app.
--
-- One row per app install: its push token (FCM on Android, APNs on iOS) and
-- the account currently signed in there. Written only by /api/push/devices
-- (src/routes/api.push.devices.ts) and read only by the server's sender
-- (src/lib/push.server.ts), both with the service-role key after checking the
-- caller's session. So: RLS on, and deliberately NO policies, and no grants --
-- the browser never reads or writes a token. Anonymous accounts (storefront
-- buyers) are refused by the route, not here, because they never get a row.
--
-- token is unique, not (user_id, token): one phone has one token, and when a
-- different person signs in on that phone the row moves to them, so the last
-- person's order alerts stop arriving there.

create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique check (char_length(token) between 1 and 4096),
  platform text not null check (platform in ('android', 'ios')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index push_devices_user_idx on public.push_devices(user_id);

alter table public.push_devices enable row level security;

revoke all on table public.push_devices from anon, authenticated;
