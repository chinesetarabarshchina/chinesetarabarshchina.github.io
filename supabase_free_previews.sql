-- Run in Supabase SQL Editor BEFORE merging the frontend branch.
-- Existing books remain locked as before (0 free chapters by default).
begin;
alter table public.books
  add column if not exists free_chapters integer not null default 0;
alter table public.books
  drop constraint if exists books_free_chapters_nonnegative;
alter table public.books
  add constraint books_free_chapters_nonnegative check (free_chapters >= 0);
grant select (free_chapters) on public.books to anon, authenticated;

-- The existing get_chapter_text RPC and its paid-access checks stay unchanged.
-- This separate RPC can return ONLY published chapters in the public preview.
create or replace function public.get_preview_chapter_text(p_chapter_id text)
returns table ("text" text, img text)
language sql
stable
security definer
set search_path = ''
as $$
  with target as (
    select c.id, c.book_id, c."order", c."text", c.img, b.free_chapters
    from public.chapters c
    join public.books b on b.id = c.book_id
    where c.id::text = p_chapter_id
      and b.access_enabled is true
      and b.free_chapters > 0
      and (c.publish_at is null or c.publish_at <= now())
  )
  select t."text"::text, t.img::text
  from target t
  where (
    select count(*)
    from public.chapters c
    where c.book_id = t.book_id
      and (c.publish_at is null or c.publish_at <= now())
      and (
        coalesce(c."order", 0) < coalesce(t."order", 0)
        or (
          coalesce(c."order", 0) = coalesce(t."order", 0)
          and c.id::text collate "C" <= t.id::text collate "C"
        )
      )
  ) <= t.free_chapters;
$$;
revoke all on function public.get_preview_chapter_text(text) from public;
grant execute on function public.get_preview_chapter_text(text) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
