CREATE OR REPLACE FUNCTION public.get_chapter_text(p_chapter_id text, p_code text DEFAULT NULL::text)
 RETURNS TABLE(text text, img text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c record;
  v_paid boolean;
  v_ip text := public.client_ip();
  v_uid uuid := auth.uid();
  v_admin boolean := public.is_admin();
  n10 int := 0;
  n1d int := 0;
  nip int := 0;
  n_guest_day int := 0;
  v_hex text;
  v_wm text := chr(65279);
  v_alphabet text[] := ARRAY[chr(8203),chr(8204),chr(8205),chr(8288)];
  v_digit integer;
  v_parts text[];
  i integer;
BEGIN
  IF v_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.users u WHERE u.id::text=v_uid::text AND u.banned IS TRUE
  ) THEN RAISE EXCEPTION 'no_access'; END IF;

  SELECT ch.book_id,ch.text,ch.img,ch.publish_at INTO c
  FROM public.chapters ch WHERE ch.id::text=p_chapter_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF NOT v_admin AND c.publish_at IS NOT NULL AND c.publish_at>now() THEN
    RAISE EXCEPTION 'not_published';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.chapters preview
    JOIN public.books b ON b.id=preview.book_id
    WHERE preview.id=p_chapter_id AND b.access_enabled IS TRUE
      AND b.free_chapters>0 AND (preview.publish_at IS NULL OR preview.publish_at<=now())
      AND (
        SELECT count(*) FROM public.chapters earlier
        WHERE earlier.book_id=preview.book_id
          AND (earlier.publish_at IS NULL OR earlier.publish_at<=now())
          AND (coalesce(earlier."order",0),earlier.id COLLATE "C")
              < (coalesce(preview."order",0),preview.id COLLATE "C")
      ) < b.free_chapters
  ) AND NOT public.can_read_book(c.book_id,p_code) THEN
    IF p_code IS NOT NULL AND length(trim(p_code))>0 THEN
      RETURN QUERY SELECT '__NO_ACCESS__'::text,NULL::text; RETURN;
    END IF;
    RAISE EXCEPTION 'no_access';
  END IF;

  SELECT coalesce(b.access_enabled,false) INTO v_paid FROM public.books b WHERE b.id=c.book_id;
  IF v_paid AND NOT v_admin THEN
    -- Guests without a network address share a bounded fallback bucket.
    v_ip:=coalesce(nullif(v_ip,''),'unknown');
    -- Lock in a consistent order, so parallel requests cannot race the counters.
    IF v_ip<>'unknown' OR v_uid IS NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chapter-reads-ip:'||v_ip,0));
    END IF;
    IF v_uid IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chapter-reads-user:'||v_uid::text,0));
      SELECT count(*) INTO n10 FROM public.chapter_reads r WHERE r.user_id=v_uid AND r.at>now()-interval '10 minutes';
      SELECT count(*) INTO n1d FROM public.chapter_reads r WHERE r.user_id=v_uid AND r.at>now()-interval '1 day';
      IF n10>=30 OR n1d>=300 THEN RAISE EXCEPTION 'rate_limited'; END IF;
    END IF;
    IF v_ip<>'unknown' OR v_uid IS NULL THEN
      SELECT count(*) INTO nip FROM public.chapter_reads r WHERE r.ip=v_ip AND r.at>now()-interval '10 minutes';
      IF nip>=120 THEN RAISE EXCEPTION 'rate_limited'; END IF;
      IF v_uid IS NULL THEN
        SELECT count(*) INTO n_guest_day FROM public.chapter_reads r
        WHERE r.ip=v_ip AND r.user_id IS NULL AND r.at>now()-interval '1 day';
        IF n_guest_day>=300 THEN RAISE EXCEPTION 'rate_limited'; END IF;
      END IF;
    END IF;
    INSERT INTO public.chapter_reads(user_id,ip,book_id,chapter_id) VALUES(v_uid,v_ip,c.book_id::text,p_chapter_id);
    IF random()<0.02 THEN DELETE FROM public.chapter_reads WHERE at<now()-interval '3 days'; END IF;
  END IF;
  -- Mark paid responses before they leave the server; stored chapter content is unchanged.
  IF v_paid AND NOT v_admin AND c.text IS NOT NULL AND c.text<>'' THEN
    v_hex:=coalesce(replace(v_uid::text,'-',''),'e');
    FOR i IN 1..length(v_hex) LOOP
      v_digit:=strpos('0123456789abcdef',substr(v_hex,i,1))-1;
      v_wm:=v_wm||v_alphabet[(v_digit/4)+1]||v_alphabet[(v_digit%4)+1];
    END LOOP;
    v_wm:=v_wm||chr(65279);
    v_parts:=string_to_array(c.text,E'\n\n');
    IF array_length(v_parts,1)>0 THEN
      FOR i IN 1..array_length(v_parts,1) BY 4 LOOP
        IF length(btrim(v_parts[i]))>0 THEN
          v_parts[i]:=substr(v_parts[i],1,1)||v_wm||substr(v_parts[i],2);
        END IF;
      END LOOP;
    END IF;
    RETURN QUERY SELECT array_to_string(v_parts,E'\n\n'),c.img::text;
  ELSE
    RETURN QUERY SELECT c.text::text,c.img::text;
  END IF;
END $function$
;
