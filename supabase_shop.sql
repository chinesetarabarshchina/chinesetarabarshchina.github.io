
CREATE TABLE security_private.shop_loyalty (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 code text UNIQUE NOT NULL DEFAULT ('NEXT-'||upper(left(replace(gen_random_uuid()::text,'-',''),24))),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE security_private.shop_orders (
 payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('bundle','gift','loyalty')),
 second_book integer,
 gift_code uuid UNIQUE,
 recipient uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 claimed_at timestamptz,
 loyalty_user uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 CHECK ((kind='bundle')=(second_book IS NOT NULL)),
 CHECK ((kind='gift')=(gift_code IS NOT NULL)),
 CHECK (kind='gift' OR (recipient IS NULL AND claimed_at IS NULL)),
 CHECK (kind='loyalty' OR loyalty_user IS NULL)
);
ALTER TABLE security_private.shop_loyalty ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_private.shop_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON security_private.shop_loyalty,security_private.shop_orders FROM PUBLIC,anon,authenticated;
CREATE INDEX shop_orders_loyalty_idx ON security_private.shop_orders(loyalty_user);
CREATE INDEX shop_orders_recipient_idx ON security_private.shop_orders(recipient);
CREATE INDEX shop_orders_second_idx ON security_private.shop_orders(second_book);
CREATE OR REPLACE FUNCTION security_private.shop_price(p_user uuid,p_book integer,p_kind text,p_second integer,p_code text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE a numeric;b numeric;orig numeric;payable numeric; pct integer:=0;
BEGIN
 IF p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user::text AND NOT coalesce(u.banned,false)) THEN RETURN jsonb_build_object('error','Войдите в активный аккаунт'); END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('bundle','gift','loyalty') OR (p_kind='bundle' AND (p_second IS NULL OR p_second=p_book)) OR (p_kind<>'bundle' AND p_second IS NOT NULL) THEN RETURN jsonb_build_object('error','Некорректный заказ'); END IF;
 SELECT price INTO a FROM public.books WHERE id=p_book AND access_enabled AND price>0 AND price=round(price,2);
 IF a IS NULL THEN RETURN jsonb_build_object('error','Книга недоступна для покупки'); END IF;
 IF p_kind<>'gift' AND EXISTS(SELECT 1 FROM public.book_access WHERE user_id=p_user AND book_id=p_book) THEN RETURN jsonb_build_object('error','У вас уже есть доступ к этой книге'); END IF;
 orig:=a;
 IF p_kind='bundle' THEN
  SELECT price INTO b FROM public.books WHERE id=p_second AND access_enabled AND price>0 AND price=round(price,2);
  IF b IS NULL OR EXISTS(SELECT 1 FROM public.book_access WHERE user_id=p_user AND book_id=p_second) THEN RETURN jsonb_build_object('error','Выберите другую доступную для покупки книгу'); END IF;
  orig:=a+b;pct:=10;
 ELSIF p_kind='loyalty' THEN
  IF p_code IS NULL OR NOT EXISTS(SELECT 1 FROM security_private.shop_loyalty l WHERE l.user_id=p_user AND l.code=upper(trim(p_code))) OR NOT EXISTS(SELECT 1 FROM public.payments WHERE user_id=p_user AND status='CONFIRMED') THEN RETURN jsonb_build_object('error','Персональный промокод недоступен'); END IF;
  IF EXISTS(SELECT 1 FROM security_private.shop_orders o JOIN public.payments p ON p.id=o.payment_id WHERE o.loyalty_user=p_user AND p.status IN ('PENDING','CONFIRMED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACKED')) THEN RETURN jsonb_build_object('error','Промокод уже использован или ожидает оплаты'); END IF;
  pct:=10;
 END IF;
 payable:=round(orig*(100-pct)/100,2);
 IF payable<1 THEN RETURN jsonb_build_object('error','Некорректная стоимость'); END IF;
 RETURN jsonb_build_object('original_amount',orig,'amount',payable,'percent',pct);
END $f$;
REVOKE ALL ON FUNCTION security_private.shop_price(uuid,integer,text,integer,text) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.shop_quote(p_book integer,p_kind text,p_second integer DEFAULT NULL,p_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN RETURN security_private.shop_price(auth.uid(),p_book,p_kind,p_second,p_code); END $f$;
REVOKE ALL ON FUNCTION public.shop_quote(integer,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_quote(integer,text,integer,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.shop_quote_for(p_user uuid,p_book integer,p_kind text,p_second integer,p_code text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $f$ SELECT security_private.shop_price(p_user,p_book,p_kind,p_second,p_code) $f$;
REVOKE ALL ON FUNCTION public.shop_quote_for(uuid,integer,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION security_private.shop_price(uuid,integer,text,integer,text),public.shop_quote_for(uuid,integer,text,integer,text) TO service_role;
CREATE OR REPLACE FUNCTION public.shop_register_payment(p_id uuid,p_user uuid,p_book integer,p_kind text,p_second integer,p_code text,p_amount numeric,p_original numeric,p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE q jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('shop-user:'||p_user::text,0));
 IF (SELECT count(*) FROM public.payments WHERE user_id=p_user AND status='PENDING' AND created_at>=now()-interval '10 minutes')>=5 THEN RAISE EXCEPTION 'too_many_payments';END IF;
 q:=security_private.shop_price(p_user,p_book,p_kind,p_second,p_code);
 IF q?'error' OR (q->>'amount')::numeric IS DISTINCT FROM p_amount OR (q->>'original_amount')::numeric IS DISTINCT FROM p_original THEN RAISE EXCEPTION 'shop_price_changed'; END IF;
 INSERT INTO public.payments(id,user_id,book_id,amount,original_amount,status,analytics_session,analytics_day)
 VALUES(p_id,p_user,p_book,p_amount,p_original,'PENDING',p_session,CASE WHEN p_session IS NOT NULL THEN (now() at time zone 'Europe/Moscow')::date END);
 INSERT INTO security_private.shop_orders(payment_id,kind,second_book,gift_code,loyalty_user)
 VALUES(p_id,p_kind,p_second,CASE WHEN p_kind='gift' THEN gen_random_uuid() END,CASE WHEN p_kind='loyalty' THEN p_user END);
END $f$;
REVOKE ALL ON FUNCTION public.shop_register_payment(uuid,uuid,integer,text,integer,text,numeric,numeric,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_register_payment(uuid,uuid,integer,text,integer,text,numeric,numeric,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.shop_my()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE u uuid:=auth.uid();c text; used boolean; gifts jsonb;
BEGIN
 IF u IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=u::text AND NOT coalesce(banned,false)) THEN RAISE EXCEPTION 'forbidden';END IF;
 IF EXISTS(SELECT 1 FROM public.payments WHERE user_id=u AND status='CONFIRMED') THEN
  INSERT INTO security_private.shop_loyalty(user_id) VALUES(u) ON CONFLICT(user_id) DO NOTHING;
  SELECT code INTO c FROM security_private.shop_loyalty WHERE user_id=u;
 END IF;
 SELECT EXISTS(SELECT 1 FROM security_private.shop_orders o JOIN public.payments p ON p.id=o.payment_id WHERE o.loyalty_user=u AND p.status IN ('PENDING','CONFIRMED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACKED')) INTO used;
 SELECT coalesce(jsonb_agg(jsonb_build_object('title',coalesce(b.title,'Произведение'),'status',p.status,'claimed',o.claimed_at IS NOT NULL,'code',CASE WHEN p.status='CONFIRMED' AND o.claimed_at IS NULL THEN o.gift_code END,'created_at',p.created_at) ORDER BY p.created_at DESC),'[]'::jsonb) INTO gifts
 FROM security_private.shop_orders o JOIN public.payments p ON p.id=o.payment_id LEFT JOIN public.books b ON b.id=p.book_id WHERE p.user_id=u AND o.kind='gift';
 RETURN jsonb_build_object('loyalty_code',CASE WHEN NOT used THEN c END,'loyalty_used',used,'gifts',gifts);
END $f$;
REVOKE ALL ON FUNCTION public.shop_my() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_my() TO authenticated;
-- A paid order can confer access to one or two books, or to the claimed gift recipient.
CREATE OR REPLACE FUNCTION security_private.shop_targets(p_id uuid)
RETURNS TABLE(uid uuid,bid bigint) LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT CASE WHEN o.kind='gift' THEN o.recipient ELSE p.user_id END,p.book_id FROM public.payments p LEFT JOIN security_private.shop_orders o ON o.payment_id=p.id WHERE p.id=p_id AND (o.kind IS DISTINCT FROM 'gift' OR o.claimed_at IS NOT NULL AND o.recipient IS NOT NULL)
 UNION ALL SELECT p.user_id,o.second_book::bigint FROM public.payments p JOIN security_private.shop_orders o ON o.payment_id=p.id WHERE p.id=p_id AND o.kind='bundle'
$f$;
REVOKE ALL ON FUNCTION security_private.shop_targets(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION security_private.shop_targets(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.shop_claim(p_code uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE u uuid:=auth.uid();pid uuid;p public.payments%rowtype;o security_private.shop_orders%rowtype;hits integer;t bigint:=floor(extract(epoch from clock_timestamp())/60)::bigint;
BEGIN
 IF u IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=u::text AND NOT coalesce(banned,false)) THEN RETURN jsonb_build_object('error','Войдите в аккаунт');END IF;
 INSERT INTO security_private.submission_windows(action,actor,bucket,hits) VALUES('shop_claim','uid:'||u::text,t,1) ON CONFLICT(action,actor,bucket) DO UPDATE SET hits=security_private.submission_windows.hits+1 RETURNING security_private.submission_windows.hits INTO hits;
 IF hits>10 THEN RETURN jsonb_build_object('error','Слишком много попыток. Попробуйте позже');END IF;
 SELECT payment_id INTO pid FROM security_private.shop_orders WHERE kind='gift' AND gift_code=p_code;
 IF pid IS NULL THEN RETURN jsonb_build_object('error','Подарок недоступен');END IF;
 SELECT * INTO p FROM public.payments WHERE id=pid FOR UPDATE;
 SELECT * INTO o FROM security_private.shop_orders WHERE payment_id=pid FOR UPDATE;
 IF p.status IS DISTINCT FROM 'CONFIRMED' OR o.claimed_at IS NOT NULL OR p.user_id=u THEN RETURN jsonb_build_object('error','Подарок недоступен или уже получен');END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('payment-book:'||u::text||':'||p.book_id::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.books WHERE id=p.book_id) OR EXISTS(SELECT 1 FROM public.book_access WHERE user_id=u AND book_id=p.book_id) THEN RETURN jsonb_build_object('error','Книга уже доступна вам или больше не существует');END IF;
 UPDATE security_private.shop_orders SET recipient=u,claimed_at=now() WHERE payment_id=pid;
 INSERT INTO public.book_access(user_id,book_id,payment_id) VALUES(u,p.book_id,pid);
 RETURN jsonb_build_object('book_id',p.book_id);
END $f$;
REVOKE ALL ON FUNCTION public.shop_claim(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_claim(uuid) TO authenticated;
-- Keep the existing provider verification and terminal-state semantics for old payments.
CREATE OR REPLACE FUNCTION public.apply_verified_payment_event(p_id uuid,p_status text,p_amount numeric,p_currency text,p_payload text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE pay public.payments%rowtype;target record;alt uuid;
BEGIN
 IF coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'forbidden';END IF;
 SELECT * INTO pay FROM public.payments WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RETURN 'unknown_payment';END IF;
 IF p_currency IS DISTINCT FROM 'RUB' OR p_amount IS NULL OR p_amount<=0 OR p_amount IS DISTINCT FROM pay.amount OR p_payload IS DISTINCT FROM (pay.user_id::text||':'||pay.book_id::text) THEN RETURN 'verification_mismatch';END IF;
 IF p_status IS NULL OR p_status NOT IN ('CONFIRMED','CANCELED','EXPIRED','FAILED','CHARGEBACKED','DISPUTED','PARTIALLY_REFUNDED') THEN RETURN 'unsupported_status';END IF;
 IF pay.status='CHARGEBACKED' AND p_status<>'CHARGEBACKED' THEN RETURN 'ignored_terminal';END IF;
 IF pay.status IN ('CONFIRMED','DISPUTED','PARTIALLY_REFUNDED') AND p_status IN ('CANCELED','EXPIRED','FAILED') THEN RETURN 'ignored_stale';END IF;
 IF pay.status='PARTIALLY_REFUNDED' AND p_status='CONFIRMED' THEN RETURN 'ignored_stale';END IF;
 FOR target IN SELECT * FROM security_private.shop_targets(p_id) ORDER BY uid,bid LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('payment-book:'||target.uid::text||':'||target.bid::text,0));
 END LOOP;
 UPDATE public.payments SET status=p_status,updated_at=now() WHERE id=pay.id;
 FOR target IN SELECT * FROM security_private.shop_targets(p_id) ORDER BY uid,bid LOOP
  IF p_status='CONFIRMED' THEN
   INSERT INTO public.book_access(user_id,book_id,payment_id) VALUES(target.uid,target.bid,pay.id) ON CONFLICT(user_id,book_id) DO NOTHING;
  ELSIF p_status='CHARGEBACKED' THEN
   SELECT p.id INTO alt FROM public.payments p LEFT JOIN security_private.shop_orders o ON o.payment_id=p.id WHERE p.id<>pay.id AND p.status IN ('CONFIRMED','PARTIALLY_REFUNDED') AND ((p.user_id=target.uid AND o.kind IS DISTINCT FROM 'gift' AND (p.book_id=target.bid OR o.second_book=target.bid)) OR (o.kind='gift' AND o.recipient=target.uid AND o.claimed_at IS NOT NULL AND p.book_id=target.bid)) ORDER BY p.created_at DESC,p.id LIMIT 1;
   IF alt IS NOT NULL THEN UPDATE public.book_access SET payment_id=alt WHERE user_id=target.uid AND book_id=target.bid AND payment_id=pay.id;
   ELSE DELETE FROM public.book_access WHERE user_id=target.uid AND book_id=target.bid AND payment_id=pay.id; END IF;
  END IF;
 END LOOP;
 RETURN 'applied';
END $f$;
REVOKE ALL ON FUNCTION public.apply_verified_payment_event(uuid,text,numeric,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_verified_payment_event(uuid,text,numeric,text,text) TO service_role;
