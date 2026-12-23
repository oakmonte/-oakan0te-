-- An iOS upload can lose the HTTP response after publishing. The device reuses
-- the same post ID, and the post and its children commit in one transaction.
create table public.ios_video_post_receipts (
  post_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null
);
create index ios_video_post_receipts_user_id_idx on public.ios_video_post_receipts (user_id);
alter table public.ios_video_post_receipts enable row level security;
revoke all on public.ios_video_post_receipts from public, anon, authenticated;
grant select, insert on public.ios_video_post_receipts to service_role;

create function public.publish_ios_video_post(p_post jsonb, p_media jsonb, p_products uuid[])
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  incoming public.posts := jsonb_populate_record(null::public.posts, p_post);
  saved public.posts;
  previous_status text;
begin
  insert into public.ios_video_post_receipts (post_id, user_id, status)
    values (incoming.id, incoming.user_id, incoming.status::text)
    on conflict (post_id) do nothing;
  if not found then
    select status into previous_status from public.ios_video_post_receipts
      where post_id = incoming.id and user_id = incoming.user_id;
    if not found then
      raise exception 'Post ID is unavailable' using errcode = '23505';
    end if;
    return jsonb_build_object('id', incoming.id, 'status', previous_status);
  end if;

  insert into public.posts (
    id, user_id, media_url, media_type, thumbnail_url, audio_url, audio_name,
    audio_attribution, audio_licence, audio_source_url, media_bytes,
    created_with, caption, location, visibility, status
  ) values (
    incoming.id, incoming.user_id, incoming.media_url, incoming.media_type,
    incoming.thumbnail_url, incoming.audio_url, incoming.audio_name,
    incoming.audio_attribution, incoming.audio_licence, incoming.audio_source_url,
    incoming.media_bytes, incoming.created_with, incoming.caption, incoming.location,
    incoming.visibility, incoming.status
  )
  returning * into saved;

  insert into public.post_media (post_id, position, media_url, media_type, thumbnail_url)
    select saved.id, m.position, m.media_url, m.media_type, m.thumbnail_url
    from jsonb_populate_recordset(null::public.post_media, p_media) m;

  insert into public.post_product_tags (post_id, product_id)
    select saved.id, p.id from public.products p
    join public.stores s on s.id = p.store_id
    where s.owner_id = saved.user_id and p.id = any(p_products)
    on conflict (post_id, product_id) do nothing;

  return jsonb_build_object('id', saved.id, 'status', saved.status);
end;
$$;

revoke all on function public.publish_ios_video_post(jsonb, jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.publish_ios_video_post(jsonb, jsonb, uuid[]) to service_role;
