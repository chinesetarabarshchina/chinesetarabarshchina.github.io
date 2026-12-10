-- Add configurable free previews without changing existing access controls.
alter table public.books add column if not exists free_chapters integer not null default 0
  check (free_chapters between 0 and 100000);
grant select (free_chapters) on public.books to anon, authenticated;
CREATE OR REPLACE FUNCTION public.get_chapter_text(p_chapter_id text, p_code text DEFAULT NULL::text)
 RETURNS TABLE(text text, img text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c record;
    v_paid boolean;
      v_ip text := client_ip();
        v_uid uuid := auth.uid();
          n10 int := 0;
            n1d int := 0;
              nip int := 0;
              begin
                select ch.book_id, ch.text, ch.img, ch.publish_at into c from chapters ch where ch.id::text = p_chapter_id;
                  if not found then return; end if;
                    if not is_admin() and c.publish_at is not null and c.publish_at > now() then
                        raise exception 'not_published';
                          end if;
                            if not exists (
    select 1 from public.chapters preview
    join public.books b on b.id=preview.book_id
    where preview.id=p_chapter_id
      and b.access_enabled is true
      and b.free_chapters>0
      and (preview.publish_at is null or preview.publish_at<=now())
      and (
        select count(*) from public.chapters earlier
        where earlier.book_id=preview.book_id
          and (earlier.publish_at is null or earlier.publish_at<=now())
          and (coalesce(earlier."order",0), earlier.id collate "C") <
              (coalesce(preview."order",0), preview.id collate "C")
      ) < b.free_chapters
  ) and not can_read_book(c.book_id, p_code) then
                                if p_code is not null and length(trim(p_code)) > 0 then
                                      return query select '__NO_ACCESS__'::text, null::text;
                                            return;
                                                end if;
                                                    raise exception 'no_access';
                                                      end if;
                                                        select coalesce(b.access_enabled, false) into v_paid from books b where b.id = c.book_id;
                                                          if v_paid and not is_admin() then
                                                              if v_uid is not null then
                                                                    select count(*) into n10 from chapter_reads r where r.user_id = v_uid and r.at > now() - interval '10 minutes';
                                                                          select count(*) into n1d from chapter_reads r where r.user_id = v_uid and r.at > now() - interval '1 day';
                                                                                if n10 >= 30 or n1d >= 300 then raise exception 'rate_limited'; end if;
                                                                                    end if;
                                                                                        if v_ip is not null and v_ip <> 'unknown' then
                                                                                              select count(*) into nip from chapter_reads r where r.ip = v_ip and r.at > now() - interval '10 minutes';
                                                                                                    if nip >= 120 then raise exception 'rate_limited'; end if;
                                                                                                        end if;
                                                                                                            insert into chapter_reads(user_id, ip, book_id, chapter_id) values (v_uid, v_ip, c.book_id::text, p_chapter_id);
                                                                                                                if random() < 0.02 then
                                                                                                                      delete from chapter_reads where at < now() - interval '3 days';
                                                                                                                          end if;
                                                                                                                            end if;
                                                                                                                              return query select c.text::text, c.img::text;
                                                                                                                              end $function$;
notify pgrst, 'reload schema';
