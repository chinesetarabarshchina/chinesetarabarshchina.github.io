-- Separate authenticated offline allowance; existing online reader limits unchanged.
CREATE TABLE IF NOT EXISTS security_private.offline_chapter_reads (
  user_id uuid NOT NULL,
  ip text,
  book_id bigint NOT NULL,
  chapter_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE security_private.offline_chapter_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE security_private.offline_chapter_reads FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS offline_chapter_reads_user_at_idx ON security_private.offline_chapter_reads(user_id,at);
CREATE INDEX IF NOT EXISTS offline_chapter_reads_ip_at_idx ON security_private.offline_chapter_reads(ip,at);
CREATE INDEX IF NOT EXISTS offline_chapter_reads_at_idx ON security_private.offline_chapter_reads(at);

CREATE OR REPLACE FUNCTION public.get_offline_chapter(p_chapter_id text)
RETURNS TABLE(text text,img text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE
  v_uid uuid:=auth.uid();
  v_ip text:=public.client_ip();
  c record;
  v_n10 integer;
  v_n1d integer;
  v_nip integer;
  v_hex text;
  v_wm text:=chr(65279);
  v_alphabet text[]:=ARRAY[chr(8203),chr(8204),chr(8205),chr(8288)];
  v_digit integer;
  v_parts text[];
  i integer;
BEGIN
  IF v_uid IS NULL OR p_chapter_id IS NULL OR length(p_chapter_id)>200 OR NOT EXISTS(
    SELECT 1 FROM public.users u WHERE u.id=v_uid::text AND NOT coalesce(u.banned,false)
  ) THEN RAISE EXCEPTION 'no_access'; END IF;
  SELECT ch.book_id,ch.text,ch.img,ch.publish_at INTO c
  FROM public.chapters ch JOIN public.books b ON b.id=ch.book_id
  WHERE ch.id=p_chapter_id AND b.access_enabled IS TRUE
    AND EXISTS(SELECT 1 FROM public.book_access a WHERE a.user_id=v_uid AND a.book_id=ch.book_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'no_access'; END IF;
  IF c.publish_at IS NOT NULL AND c.publish_at>now() THEN RAISE EXCEPTION 'not_published'; END IF;
  IF v_ip IS NOT NULL AND v_ip<>'unknown' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('offline-chapter-ip:'||v_ip,0));
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('offline-chapter-user:'||v_uid::text,0));
  SELECT count(*) FILTER(WHERE r.at>now()-interval '10 minutes'),count(*) INTO v_n10,v_n1d
  FROM security_private.offline_chapter_reads r WHERE r.user_id=v_uid AND r.at>now()-interval '1 day';
  IF v_n10>=160 OR v_n1d>=300 THEN RAISE EXCEPTION 'rate_limited'; END IF;
  IF v_ip IS NOT NULL AND v_ip<>'unknown' THEN
    SELECT count(*) INTO v_nip FROM security_private.offline_chapter_reads r WHERE r.ip=v_ip AND r.at>now()-interval '10 minutes';
    IF v_nip>=480 THEN RAISE EXCEPTION 'rate_limited'; END IF;
  END IF;
  INSERT INTO security_private.offline_chapter_reads(user_id,ip,book_id,chapter_id) VALUES(v_uid,v_ip,c.book_id,p_chapter_id);
  IF random()<0.02 THEN DELETE FROM security_private.offline_chapter_reads WHERE at<now()-interval '3 days'; END IF;
  -- Same invisible mark as the existing reader, attached before the text leaves the server.
  v_hex:=replace(v_uid::text,'-','');
  FOR i IN 1..length(v_hex) LOOP
    v_digit:=strpos('0123456789abcdef',substr(v_hex,i,1))-1;
    v_wm:=v_wm||v_alphabet[(v_digit/4)+1]||v_alphabet[(v_digit%4)+1];
  END LOOP;
  v_wm:=v_wm||chr(65279);
  v_parts:=string_to_array(c.text,E'\n\n');
  IF array_length(v_parts,1)>0 THEN
    FOR i IN 1..array_length(v_parts,1) BY 4 LOOP
      v_parts[i]:=v_parts[i]||v_wm;
    END LOOP;
  END IF;
  RETURN QUERY SELECT array_to_string(v_parts,E'\n\n'),c.img::text;
END $function$;
REVOKE ALL ON FUNCTION public.get_offline_chapter(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_offline_chapter(text) TO authenticated;
