CREATE OR REPLACE FUNCTION public.save_reader_position_exact(p_book_id bigint,p_chapter_id text,p_para integer,p_at bigint,p_fraction numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $function$
DECLARE
 v_uid text:=auth.uid()::text;
 v_progress jsonb;
 v_rank integer;
 v_order integer;
 v_banned boolean;
 v_old_t bigint:=0;
 v_old_rank integer:=0;
 v_now bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 v_t bigint;
 v_key text:='pos_'||p_book_id::text;
BEGIN
 IF v_uid IS NULL OR p_book_id IS NULL OR p_chapter_id IS NULL OR length(p_chapter_id)>200 OR p_para IS NULL OR p_para<0 OR p_para>1000000 OR p_at IS NULL OR p_at<=0 OR p_fraction IS NULL OR p_fraction<0 OR p_fraction>0.99 THEN RAISE EXCEPTION 'invalid_position'; END IF;
 SELECT coalesce(c."order",0) INTO v_order FROM public.chapters c WHERE c.book_id=p_book_id AND c.id=p_chapter_id AND (c.publish_at IS NULL OR c.publish_at<=now());
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid_chapter'; END IF;
 SELECT count(*)::integer INTO v_rank FROM public.chapters c WHERE c.book_id=p_book_id AND (c.publish_at IS NULL OR c.publish_at<=now()) AND (coalesce(c."order",0),c.id COLLATE "C")<=(v_order,p_chapter_id COLLATE "C");
 SELECT u.read_progress,u.banned INTO v_progress,v_banned FROM public.users u WHERE u.id=v_uid FOR UPDATE;
 IF NOT FOUND OR coalesce(v_banned,false) THEN RAISE EXCEPTION 'no_access'; END IF;
 IF jsonb_typeof(v_progress) IS DISTINCT FROM 'object' THEN v_progress:='{}'::jsonb; END IF;
 IF (v_progress->v_key->>'t')~'^[0-9]{1,15}$' THEN v_old_t:=(v_progress->v_key->>'t')::bigint; END IF;
 IF (v_progress->>p_book_id::text)~'^[0-9]{1,8}$' THEN v_old_rank:=(v_progress->>p_book_id::text)::integer; END IF;
 v_t:=least(p_at,v_now+300000);
 IF v_t>=least(v_old_t,v_now+300000) THEN
  v_progress:=v_progress||jsonb_build_object(v_key,jsonb_build_object('ch',p_chapter_id,'p',p_para,'f',round(p_fraction,4),'t',v_t),'last_'||p_book_id::text,p_chapter_id);
 END IF;
 v_progress:=v_progress||jsonb_build_object(p_book_id::text,greatest(v_old_rank,v_rank));
 UPDATE public.users SET read_progress=v_progress WHERE id=v_uid;
 RETURN v_progress;
END $function$;
REVOKE ALL ON FUNCTION public.save_reader_position_exact(bigint,text,integer,bigint,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_reader_position_exact(bigint,text,integer,bigint,numeric) TO authenticated;
