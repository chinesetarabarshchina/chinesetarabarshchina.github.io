// Создаёт платёж в Platega для выбранной книги и возвращает ссылку на оплату.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Ключ сервера: новый формат (SUPABASE_SECRET_KEYS), а если его нет, старый service_role
function serverKey(): string {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    if (k && k.default) return k.default;
  } catch (_) { /* берём старый */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({error:"Недопустимый метод"},405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, serverKey());
    const authHeader=req.headers.get("Authorization")||"";
    if(!/^Bearer [^\s]+$/i.test(authHeader)) return json({error:"Войдите в аккаунт"},401);
    const jwt=authHeader.slice(7);
    const { data: { user }, error: authError } = await admin.auth.getUser(jwt);
    if(authError) return json({error:"Войдите в аккаунт"},401);
    if (!user) return json({ error: "Войдите в аккаунт" }, 401);

    let input: any;
    try{input=await req.json();}catch(_){return json({error:"Некорректный запрос"},400);}
    const { book_id, method, return_url, promo_code, expected_amount, analytics_session, shop_kind, second_book_id, shop_code } = input||{};
    const special=shop_kind!=null;
    if(special&&(!["bundle","gift","loyalty"].includes(shop_kind)||promo_code!=null||(shop_kind==="bundle"?(!Number.isSafeInteger(second_book_id)||second_book_id<=0||second_book_id===book_id):second_book_id!=null)||(shop_kind==="loyalty"?(typeof shop_code!=="string"||!/^NEXT-[0-9A-F]{24}$/.test(shop_code)):shop_code!=null)))return json({error:"Некорректный заказ"},400);
    if(!special&&(second_book_id!=null||shop_code!=null))return json({error:"Некорректный заказ"},400);
    const sessionId=typeof analytics_session==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(analytics_session)?analytics_session:null;
    if(promo_code!=null&&(typeof promo_code!=="string"||promo_code.length>32))return json({error:"Некорректный промокод"},400);
    if(!Number.isSafeInteger(book_id)||book_id<=0||![2,13].includes(method)) return json({error:"Некорректные параметры оплаты"},400);
    const { data: book, error: bookError } = await admin.from("books").select("id,title,price,access_enabled").eq("id", book_id).maybeSingle();
    if(bookError) return json({error:"Не удалось проверить произведение"},503);
    if (!book || !book.access_enabled || !Number.isFinite(Number(book.price)) || Number(book.price)<=0 || Math.abs(Number(book.price)*100-Math.round(Number(book.price)*100))>0.000001) return json({ error: "Эта книга не продаётся" }, 400);

    const { data: has, error: accessError } = await admin.from("book_access").select("book_id")
      .eq("user_id", user.id).eq("book_id", book.id).maybeSingle();
    if(accessError) return json({error:"Не удалось проверить доступ"},503);
    if (has && shop_kind!=="gift") return json({ already: true });

    // Защита от спама: не больше 5 неоплаченных попыток за 10 минут на одного человека
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count, error: countError } = await admin.from("payments").select("id", { count: "exact", head: true })
      .eq("user_id", user.id).eq("status", "PENDING").gte("created_at", since);
    if(countError) return json({error:"Не удалось проверить лимит платежей"},503);
    if ((count ?? 0) >= 5) return json({ error: "Слишком много попыток, подождите несколько минут" }, 429);
    // Always compute the payable amount on the server, including for non-promo purchases.
    const {data:quote,error:quoteError}=special
      ? await admin.rpc("shop_quote_for",{p_user:user.id,p_book:book.id,p_kind:shop_kind,p_second:second_book_id??null,p_code:shop_code??null})
      : await admin.rpc("payment_promo_price",{p_book:book.id,p_code:promo_code||null,p_user:user.id});
    if(quoteError||!quote||quote.error)return json({error:quote?.error||"Не удалось проверить стоимость"},400);
    const payable=Number(quote.amount),original=Number(quote.original_amount);
    if(!Number.isFinite(payable)||payable<=0||!Number.isFinite(original)||original<payable)return json({error:"Некорректная цена"},503);
    if(expected_amount!=null&&(typeof expected_amount!=="number"||!Number.isFinite(expected_amount)||Math.round(expected_amount*100)!==Math.round(payable*100)))return json({error:"Стоимость изменилась. Проверьте сумму заново."},409);
    if((special||quote.code)&&expected_amount==null)return json({error:"Сначала подтвердите стоимость со скидкой."},400);

    // Возврат только на свой сайт: сравниваем origin, а не начало строки
    const site = Deno.env.get("SITE_URL")!; // например https://chinesetarabarshchina.github.io
    let back = site;
    try {
      const u = new URL(String(return_url || ""));
      if (u.origin === new URL(site).origin) back = u.origin + u.pathname;
    } catch (_) { /* оставляем site */ }
    const res = await fetch("https://app.platega.io/transaction/process", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-MerchantId": Deno.env.get("PLATEGA_MERCHANT_ID")!,
        "X-Secret": Deno.env.get("PLATEGA_SECRET")!,
      },
      signal:AbortSignal.timeout(15000),
      redirect:"error",
      body: JSON.stringify({
        paymentMethod: method, // 2 = СБП, 13 = криптовалюта
        paymentDetails: { amount: payable, currency: "RUB" },
        description: shop_kind==="bundle"?`Комплект из двух произведений: ${book.title}`:shop_kind==="gift"?`Подарок: ${book.title}`:`Доступ к «${book.title}»`,
        return: `${back}?paid=${book.id}`,
        failedUrl: `${back}?payfail=${book.id}`,
        payload: `${user.id}:${book.id}`,
      }),
    });
    const raw = await res.text();
    let tx: any = {};
    try { tx = JSON.parse(raw); } catch (_) { /* не JSON */ }
    if (!res.ok || !tx.transactionId) {
      console.error("PLATEGA",res.status);
      return json({ error: "Platega отклонила запрос" }, 502);
    }

    if(typeof tx.transactionId!=="string"||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tx.transactionId)) return json({error:"Некорректный идентификатор платежа"},502);
    try {
      const redirect=new URL(tx.redirect);
      if(redirect.protocol!=="https:"||redirect.username||redirect.password) throw new Error("unsafe redirect");
    } catch(_) { return json({error:"Некорректная ссылка оплаты"},502); }
    // Если запись о платеже не создалась, оплату не начинаем: иначе вебхук не найдёт платёж и доступ не выдаст
    const { error: insErr } = special
      ? await admin.rpc("shop_register_payment",{p_id:tx.transactionId,p_user:user.id,p_book:book.id,p_kind:shop_kind,p_second:second_book_id??null,p_code:shop_code??null,p_amount:payable,p_original:original,p_session:sessionId})
      : await admin.from("payments").insert({
      id: tx.transactionId, user_id: user.id, book_id: book.id, amount: payable, original_amount: original, promo_code: quote.code||null, analytics_session:sessionId, analytics_day:sessionId?new Date().toISOString().slice(0,10):null, status: "PENDING",
    });
    if (insErr) {
      console.error("PAYMENTS_INSERT", insErr.code);
      return json({ error: "Не удалось создать платёж, попробуйте ещё раз" }, 500);
    }
    return json({ redirect: tx.redirect });
  } catch (e) {
    console.error("payment create failed",e instanceof Error?e.name:"unknown");
    return json({ error: "Внутренняя ошибка, попробуйте позже" }, 500);
  }
});