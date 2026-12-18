-- Reports and review actions stay server-only. A hide leaves the seller's
-- publishing state, inventory and orders intact. The report that hid an item
-- is also the only one from which staff can restore it.
create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users(id) on delete set null,
  target_kind text not null check (target_kind in ('post', 'product', 'store')),
  target_id uuid not null,
  subject text not null check (char_length(subject) between 1 and 240),
  preview_url text check (char_length(preview_url) <= 2048),
  context_path text check (char_length(context_path) <= 512),
  reason text not null check (reason in ('spam', 'fraud', 'abuse', 'unsafe', 'other')),
  details text not null default '' check (char_length(details) <= 500),
  status text not null default 'open' check (status in ('open', 'dismissed', 'hidden', 'restored')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  review_note text check (char_length(review_note) <= 500)
);

alter table public.content_reports enable row level security;
revoke all on table public.content_reports from public, anon, authenticated;
grant select, insert, update on table public.content_reports to service_role;

create unique index content_reports_one_open_per_reporter
  on public.content_reports (reporter_id, target_kind, target_id)
  where status = 'open' and reporter_id is not null;
create index content_reports_reporter_created
  on public.content_reports (reporter_id, created_at desc);
create index content_reports_open_queue
  on public.content_reports (created_at, id) where status = 'open';
create index content_reports_reviewed_queue
  on public.content_reports (reviewed_at desc, id desc) where status <> 'open';

alter table public.posts add column moderation_report_id uuid references public.content_reports(id);
alter table public.products add column moderation_report_id uuid references public.content_reports(id);
alter table public.stores add column moderation_report_id uuid references public.content_reports(id);

-- Owners still need their existing dashboard read and write privileges.
-- Browser clients may update their content but may never grant or clear a hide.
create schema if not exists moderation_private;
revoke all on schema moderation_private from public, anon, authenticated;

create function moderation_private.protect_content_hide()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') and new.moderation_report_id is distinct from
    (case when tg_op = 'INSERT' then null::uuid else old.moderation_report_id end)
  then
    raise insufficient_privilege using message = 'Only staff can change moderation visibility.';
  end if;
  return new;
end;
$$;
revoke execute on function moderation_private.protect_content_hide() from public, anon, authenticated;

create trigger protect_post_hide before insert or update on public.posts
  for each row execute function moderation_private.protect_content_hide();
create trigger protect_product_hide before insert or update on public.products
  for each row execute function moderation_private.protect_content_hide();
create trigger protect_store_hide before insert or update on public.stores
  for each row execute function moderation_private.protect_content_hide();

-- The restrictive policies layer on top of existing audience and ownership policies.
create policy hide_moderated_posts on public.posts as restrictive for select
  to anon, authenticated using (moderation_report_id is null or user_id = (select auth.uid()));

create policy hide_moderated_stores on public.stores as restrictive for select
  to anon, authenticated using (moderation_report_id is null or owner_id = (select auth.uid()));

create policy hide_moderated_products on public.products as restrictive for select
  to anon, authenticated using (
    exists (
      select 1 from public.stores s where s.id = products.store_id
      and (products.moderation_report_id is null or s.owner_id = (select auth.uid()))
    )
  );

-- Hide catalogue data when its parent is invisible. Post media and tags
-- already gate their reads on the parent post.
create policy hide_moderated_variants on public.product_variants as restrictive for select
  to anon, authenticated using (
    exists (select 1 from public.products p where p.id = product_variants.product_id)
  );
create policy hide_moderated_options on public.product_options as restrictive for select
  to anon, authenticated using (
    exists (select 1 from public.products p where p.id = product_options.product_id)
  );
create policy hide_moderated_measurements on public.product_size_measurements as restrictive for select
  to anon, authenticated using (
    exists (select 1 from public.products p where p.id = product_size_measurements.product_id)
  );
create policy hide_moderated_collections on public.collections as restrictive for select
  to anon, authenticated using (
    exists (select 1 from public.stores s where s.id = collections.store_id)
  );
create policy hide_moderated_theme on public.store_theme_customizations as restrictive for select
  to anon, authenticated using (
    exists (select 1 from public.stores s where s.id = store_theme_customizations.store_id)
  );

-- The report handler verifies the bearer and reads the target as the caller
-- before calling this. Serialize the limit and deduplication per account.
create function public.submit_content_report(
  p_reporter uuid, p_kind text, p_target uuid, p_subject text, p_preview text,
  p_path text, p_reason text, p_details text
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_reporter::text, 0));
  if exists (
    select 1 from public.content_reports
    where reporter_id = p_reporter and target_kind = p_kind
      and target_id = p_target and status = 'open'
  ) then
    return;
  end if;

  if (
    select count(*) from public.content_reports
    where reporter_id = p_reporter and created_at >= now() - interval '1 hour'
  ) >= 10 then
    raise sqlstate 'PT429' using message = 'Too many reports. Try again in an hour.';
  end if;

  insert into public.content_reports (
    reporter_id, target_kind, target_id, subject, preview_url, context_path, reason, details
  ) values (p_reporter, p_kind, p_target, p_subject, p_preview, p_path, p_reason, p_details);
end;
$$;

create function public.list_content_reports(p_reviewed boolean, p_offset integer)
returns table (
  id uuid, target_kind text, target_id uuid, subject text, preview_url text,
  context_path text, reason text, details text, status text, created_at timestamptz,
  reviewed_at timestamptz, review_note text, target_exists boolean, hidden_by_report_id uuid
)
language sql stable
set search_path = ''
as $$
  select r.id, r.target_kind, r.target_id, r.subject, r.preview_url, r.context_path,
    r.reason, r.details, r.status, r.created_at, r.reviewed_at, r.review_note,
    coalesce(p.id, v.id, s.id) is not null,
    coalesce(p.moderation_report_id, v.moderation_report_id, s.moderation_report_id)
  from public.content_reports r
  left join public.posts p on r.target_kind = 'post' and r.target_id = p.id
  left join public.products v on r.target_kind = 'product' and r.target_id = v.id
  left join public.stores s on r.target_kind = 'store' and r.target_id = s.id
  where (r.status <> 'open') = p_reviewed
  order by case when p_reviewed then r.reviewed_at end desc,
    case when not p_reviewed then r.created_at end asc, r.id asc
  limit 31 offset greatest(p_offset, 0);
$$;

-- The visibility change, report decision and existing staff audit entry
-- commit together. Conditional updates guard against other reviews winning a race.
create function public.review_content_report(
  p_report uuid, p_staff uuid, p_action text, p_note text
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  report public.content_reports%rowtype;
  target_table text;
  expected_hide uuid;
  next_hide uuid;
  affected integer;
begin
  if not exists (
    select 1 from public.staff_members where user_id = p_staff and role in ('admin', 'support')
  ) then
    raise sqlstate 'PT404' using message = 'Not found.';
  end if;
  if p_action is null or p_action not in ('dismiss', 'hide', 'restore') then
    raise sqlstate 'PT400' using message = 'Invalid review action.';
  end if;

  select * into report from public.content_reports where id = p_report for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Report not found.';
  end if;
  if (p_action = 'restore' and report.status <> 'hidden')
    or (p_action <> 'restore' and report.status <> 'open')
  then
    raise sqlstate 'PT409' using message = 'This report was already updated. Refresh the queue.';
  end if;

  if p_action <> 'dismiss' then
    target_table := case report.target_kind
      when 'post' then 'posts' when 'product' then 'products' when 'store' then 'stores' end;
    expected_hide := case when p_action = 'restore' then p_report end;
    next_hide := case when p_action = 'hide' then p_report end;
    execute format(
      'update public.%I set moderation_report_id = $1
       where id = $2 and moderation_report_id is not distinct from $3',
      target_table
    ) using next_hide, report.target_id, expected_hide;
    get diagnostics affected = row_count;
    if affected <> 1 then
      raise sqlstate 'PT409' using message = 'The item was removed or its visibility changed. Refresh the queue.';
    end if;
  end if;

  update public.content_reports
    set status = case p_action when 'dismiss' then 'dismissed'
      when 'hide' then 'hidden' else 'restored' end,
      reviewed_at = now(),
      review_note = nullif(p_note, '')
  where id = p_report;

  insert into public.staff_actions(staff_id, action, detail)
  values (p_staff, 'content_report_' || p_action, jsonb_build_object(
    'report_id', p_report, 'target_kind', report.target_kind, 'target_id', report.target_id,
    'note', nullif(p_note, '')
  ));
end;
$$;

revoke execute on function
  public.submit_content_report(uuid, text, uuid, text, text, text, text, text),
  public.list_content_reports(boolean, integer),
  public.review_content_report(uuid, uuid, text, text)
from public, anon, authenticated;
grant execute on function
  public.submit_content_report(uuid, text, uuid, text, text, text, text, text),
  public.list_content_reports(boolean, integer),
  public.review_content_report(uuid, uuid, text, text)
to service_role;
