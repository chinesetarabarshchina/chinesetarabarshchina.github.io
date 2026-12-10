-- Free chapter previews: run in Supabase SQL Editor BEFORE deploying index.html.
-- Does not change existing paid chapter RPC, payment, code redemption or RLS.
-- Public access is granted ONLY to the first N published chapters of locked books.
-- Existing books default to zero previews.
begin;

alter table public.books
  add column if not exists free_chapters integer not null default 0
  check (free_chapters between 0 and 100000);

grant select (free_chapters) on public.books to anon, authenticated;

create or replace function public.get_free_preview_text(p_chapter_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  result jsonb;
begin
  select pg_catalog.jsonb_build_object('text', c.text, 'img', c.img)
    into result
    from public.chapters c
    join public.books b on b.id = c.book_id
    where c.id::text = p_chapter_id
      and b.access_enabled is true
      and b.free_chapters > 0
      and (c.publish_at is null or c.publish_at <= pg_catalog.now())
      and (
        select count(*)
        from public.chapters preceding
        where preceding.book_id = c.book_id
          and (preceding.publish_at is null or preceding.publish_at <= pg_catalog.now())
          and (
            coalesce(preceding."order", 0), preceding.id::text collate "C"
          ) < (
            coalesce(c."order", 0), c.id::text collate "C"
          )
      ) < b.free_chapters;

  if not found then
    raise exception 'no_access' using errcode = 'P0001';
  end if;
  return result;
end;
$function$;

revoke all on function public.get_free_preview_text(text) from public;
grant execute on function public.get_free_preview_text(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;

-- Acceptance checklist (use a test locked book, not a live reader's account):
-- 1. Set free_chapters=3 in admin and publish at least 4 chapters.
-- 2. Guest/anonymous can open chapters 1..3 and see the book list.
-- 3. Calling get_free_preview_text with chapter 4 or an unpublished chapter
--    must raise no_access, including when called directly via REST.
-- 4. Existing get_chapter_text must still reject unpaid non-preview chapters.
-- 5. Existing REST chapter-text column permissions/RLS must not expose paid
--    text; this migration intentionally does not modify existing policies.
-- 6. A paying reader or valid code holder still reads all permitted chapters
--    via the original get_chapter_text. Admin can still edit chapters.
-- 7. Changing free_chapters to 0 immediately disables the new preview RPC.
-- 8. Verify bookmarks, chapter search, schedule, mobile and payment modal.
-- If any check fails, do not deploy the frontend until corrected.
