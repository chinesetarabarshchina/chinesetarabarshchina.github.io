
-- Preserve legacy per-book numeric progress. JSON array indices were book IDs.
CREATE OR REPLACE FUNCTION security_private.normalize_reader_progress(p jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
 SELECT CASE WHEN jsonb_typeof(p)='object' THEN p
 WHEN jsonb_typeof(p)='array' THEN coalesce((SELECT jsonb_object_agg((e.ordinality-1)::text,e.value)
 FROM jsonb_array_elements(p) WITH ORDINALITY AS e(value,ordinality)
 WHERE e.value<>'null'::jsonb),'{}'::jsonb)
 ELSE '{}'::jsonb END
$f$;
REVOKE ALL ON FUNCTION security_private.normalize_reader_progress(jsonb) FROM PUBLIC,anon,authenticated;
ALTER TABLE public.users ALTER COLUMN read_progress SET DEFAULT '{}'::jsonb;
-- This database-level update preserves all non-null legacy entries.
DO $f$
DECLARE before_entries bigint;after_entries bigint;
BEGIN
 LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
 SELECT count(*) INTO before_entries FROM public.users u CROSS JOIN LATERAL jsonb_each(security_private.normalize_reader_progress(u.read_progress)) e;
 UPDATE public.users SET read_progress=security_private.normalize_reader_progress(read_progress) WHERE jsonb_typeof(read_progress) IS DISTINCT FROM 'object';
 SELECT count(*) INTO after_entries FROM public.users u CROSS JOIN LATERAL jsonb_each(u.read_progress) e;
 IF before_entries<>after_entries THEN RAISE EXCEPTION 'progress_migration_count_mismatch';END IF;
END $f$;
-- Self-service profile updates must not spoof the verified Auth email, and old clients
-- may still submit the old array representation. Keep existing admin/service workflows.
CREATE OR REPLACE FUNCTION public.protect_user_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE verified_email text;
BEGIN
 NEW.read_progress:=security_private.normalize_reader_progress(NEW.read_progress);
 IF TG_OP='UPDATE' AND NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'immutable_profile_id';END IF;
 IF auth.uid() IS NOT NULL AND NEW.id=auth.uid()::text THEN
  SELECT email INTO verified_email FROM auth.users WHERE id=auth.uid();
  IF verified_email IS NOT NULL THEN NEW.email:=verified_email;END IF;
 END IF;
 IF coalesce(auth.role(),'')='service_role' OR auth.uid() IS NULL OR public.is_admin() THEN RETURN NEW;END IF;
 IF TG_OP='INSERT' THEN NEW.role:='user';NEW.banned:=false;
 ELSE NEW.role:=OLD.role;NEW.banned:=OLD.banned;END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.protect_user_fields() FROM PUBLIC,anon,authenticated;
-- A removed authenticator must not turn a privileged session into a password-only admin.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT auth.uid() IS NOT NULL AND (auth.jwt()->>'aal')='aal2'
 AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=auth.uid()::text AND u.role='admin' AND NOT coalesce(u.banned,false))
 AND EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=auth.uid() AND f.status='verified')
$f$;
-- Do not allow a blocked or missing account to redeem a code.
CREATE OR REPLACE FUNCTION public.redeem_book_code(p_book_id bigint,p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=auth.uid()::text AND NOT coalesce(u.banned,false)) THEN RETURN false;END IF;
 IF NOT public.try_code(p_book_id,p_code) THEN RETURN false;END IF;
 INSERT INTO public.book_access(user_id,book_id) VALUES(auth.uid(),p_book_id) ON CONFLICT DO NOTHING;
 RETURN true;
END $f$;
-- Gate the new shop quote endpoint as well as the existing promo quote endpoint.
CREATE OR REPLACE FUNCTION public.shop_quote(p_book integer,p_kind text,p_second integer DEFAULT NULL,p_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE u uuid:=auth.uid(); hits integer; t bigint:=floor(extract(epoch from clock_timestamp())/60)::bigint;
BEGIN
 IF u IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=u::text AND NOT coalesce(banned,false)) THEN RETURN jsonb_build_object('error','Войдите в активный аккаунт');END IF;
 INSERT INTO security_private.submission_windows(action,actor,bucket,hits) VALUES('shop_quote','uid:'||u::text,t,1)
 ON CONFLICT(action,actor,bucket) DO UPDATE SET hits=security_private.submission_windows.hits+1 RETURNING security_private.submission_windows.hits INTO hits;
 IF hits>30 THEN RETURN jsonb_build_object('error','Слишком много попыток. Попробуйте позже');END IF;
 RETURN security_private.shop_price(u,p_book,p_kind,p_second,p_code);
END $f$;
REVOKE ALL ON FUNCTION public.shop_quote(integer,text,integer,text),public.redeem_book_code(bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_quote(integer,text,integer,text),public.redeem_book_code(bigint,text) TO authenticated;
