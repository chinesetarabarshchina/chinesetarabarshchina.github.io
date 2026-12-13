'use strict';
const $=id=>document.getElementById(id);
try{if(['dark','night','blue'].includes(localStorage.getItem('theme')))document.documentElement.classList.add('dark');}catch(_){}
const sb=window.supabase?.createClient('https://dytcthyberbwhnyyiadg.supabase.co','eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR5dGN0aHliZXJid2hueXlpYWRnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYxMDY0MjIsImV4cCI6MjA5MTY4MjQyMn0.kvEl7LTjx0YEsZ0BYaZSOKjyig8JaByqE7KRe6Fv9BM',{auth:{persistSession:true,autoRefreshToken:true}});
const money=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
const q=new URLSearchParams(location.search),requested=Number(q.get('book')),gift=(location.hash.match(/^#gift=([0-9a-f-]{36})$/i)||[])[1];
const giftValid=gift&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(gift);
let books=[],owned=new Set(),user=null,personal=null,epoch=0,claimDone=false;
const paidBook=q.has('paid')&&!q.has('payfail')?Number(q.get('paid')):0;
const giftReconcileAttempts=new Map();
async function reconcileGiftReturn(seq){
 const uid=user?.id;
 if(!uid||seq!==epoch||!Number.isSafeInteger(paidBook)||paidBook<=0)return;
 const now=Date.now(),last=giftReconcileAttempts.get(uid)||0;
 if(now-last<15000)return;
 giftReconcileAttempts.set(uid,now);
 const status=$('return-status');status.hidden=false;status.textContent='Проверяем оплату подарка…';
 try{
  const {data,error}=await sb.functions.invoke('platega-webhook',{body:{action:'reconcile',book_id:paidBook}});
  if(seq!==epoch||user?.id!==uid)return;
  if(error||!data)throw Error('reconcile unavailable');
  const results=data.results||{};
  status.textContent=Number(results.confirmed)>0?'Проверка завершена. Подтверждённые подарки доступны ниже.':Number(data.checked)===0?'Нет ожидающих платежей по этому произведению. Проверьте список подарков ниже.':'Проверка завершена. Если платёж ещё не подтверждён, обновите статус позже. Не оплачивайте повторно.';
 }catch(_){if(seq===epoch&&user?.id===uid)status.textContent='Не удалось проверить платёж. Если деньги списаны, не платите повторно; обновите статус позже или обратитесь в поддержку.';}
}
// A gift link may be opened in an already active tab.
window.addEventListener('hashchange',()=>{if(location.hash.startsWith('#gift='))location.reload();});
function node(tag,text){const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;}
function link(id,path){const e=$(id);if(path){e.href=path;e.setAttribute('aria-disabled','false');}else{e.removeAttribute('href');e.setAttribute('aria-disabled','true');}}
function pay(id,mode,second){return 'pay.html?book='+encodeURIComponent(id)+'&mode='+mode+(second?'&second='+encodeURIComponent(second):'');}
function lookup(id){return books.find(b=>String(b.id)===String(id));}
function choices(id,items,preferred){const e=$(id),before=preferred||e.value;e.replaceChildren(node('option','Выберите произведение'));e.firstChild.value='';for(const b of items){const o=node('option',b.title+' · '+money(b.price));o.value=String(b.id);e.append(o);}e.disabled=!items.length;if(items.some(b=>String(b.id)===String(before)))e.value=String(before);}
function update(){
 const eligible=books.filter(b=>!owned.has(String(b.id)));
 const a=lookup($('first').value);choices('second',eligible.filter(b=>!a||String(b.id)!==String(a.id)));
 const b=lookup($('second').value),valid=a&&b&&a.id!==b.id&&!owned.has(String(a.id))&&!owned.has(String(b.id));
 const sum=valid?Number(a.price)+Number(b.price):0,discount=Math.round(sum*90)/100;
 $('bundle-original').textContent=valid?money(sum):'';$('bundle-total').textContent=valid?money(discount):'—';$('bundle-saving').textContent=valid?'Экономия '+money(sum-discount):'';link('bundle-go',valid?pay(a.id,'bundle',b.id):null);
 const g=lookup($('gift-book').value);$('gift-price').textContent=g?money(g.price):'—';link('gift-go',g?pay(g.id,'gift'):null);
 const l=lookup($('loyalty-book').value);link('loyalty-go',personal&&l&&!owned.has(String(l.id))?pay(l.id,'loyalty'):null);
}
function catalog(){const eligible=books.filter(b=>!owned.has(String(b.id)));choices('first',eligible,requested);choices('second',eligible);choices('gift-book',books,requested);choices('loyalty-book',eligible);update();}
async function copyText(input,button){try{await navigator.clipboard.writeText(input.value);button.textContent='Скопировано';}catch(_){input.focus();input.select();button.textContent='Скопируйте выделенную ссылку';}}
function displayPersonal(data){
 personal=data?.loyalty_code||null;$('loyalty').replaceChildren();$('gifts').replaceChildren();
 if(!user){$('loyalty').textContent='Войдите, чтобы проверить персональную скидку.';$('gifts').textContent='Войдите, чтобы увидеть свои подарки.';update();return;}
 if(personal){const label=node('p','Ваш одноразовый код');const input=node('input');input.className='gift-url';input.readOnly=true;input.value=personal;input.setAttribute('aria-label','Персональный промокод');const b=node('button','Скопировать код');b.className='button';b.onclick=()=>copyText(input,b);$('loyalty').append(label,input,b);}
 else $('loyalty').textContent=data?.loyalty_used?'Скидка использована или зарезервирована для текущего платежа.':'Код появится после первой подтверждённой покупки.';
 for(const g of data?.gifts||[]){const row=node('div');row.className='gift-row';row.append(node('strong',g.title));const status=g.status==='CHARGEBACKED'?'Возврат платежа':g.claimed?'Подарок получен':g.status==='CONFIRMED'?'Готов к передаче':g.status==='PENDING'?'Ожидает подтверждения':g.status==='CHARGEBACKED'?'Возврат платежа':g.status==='CANCELED'?'Платёж отменён':'Платёж не завершён: '+g.status;row.append(node('span',status));if(g.code){const input=node('input');input.className='gift-url';input.readOnly=true;input.value=location.origin+location.pathname+'#gift='+g.code;input.setAttribute('aria-label','Подарочная ссылка');const b=node('button','Скопировать ссылку');b.className='button';b.onclick=()=>copyText(input,b);row.append(input,b);}$('gifts').append(row);}
 if(!$('gifts').children.length)$('gifts').textContent='Подарков пока нет.';update();
}
async function refresh(){const seq=++epoch;personal=null;owned=new Set();user=null;$('account').textContent='Проверяем аккаунт…';$('loyalty').textContent='Проверяем скидку…';$('gifts').replaceChildren();$('claim').disabled=true;update();
 try{const r=await sb.auth.getUser();if(seq!==epoch)return;user=r.data?.user||null;$('signin').hidden=!!user;$('account').textContent=user?'Вы вошли в аккаунт':'Вы можете выбрать книги сейчас, для покупки потребуется вход.';
 if(user){await reconcileGiftReturn(seq);if(seq!==epoch||!user)return;const [a,m]=await Promise.all([sb.from('book_access').select('book_id').eq('user_id',user.id),sb.rpc('shop_my')]);if(seq!==epoch)return;if(a.error||m.error)throw new Error('Не удалось проверить библиотеку или предложения. Обновите статус.');owned=new Set((a.data||[]).map(x=>String(x.book_id)));displayPersonal(m.data);}else displayPersonal(null);
 catalog();$('claim').disabled=!user||!giftValid||claimDone;
 }catch(e){if(seq!==epoch)return;$('account').textContent=e.message||'Ошибка подключения';$('loyalty').textContent='Не удалось проверить скидку.';$('gifts').textContent='Повторите попытку.';}
}
$('signin').onclick=()=>{try{sessionStorage.setItem('shop-return-v1',location.pathname+location.search+location.hash);}catch(_){}};
for(const id of ['first','second','gift-book','loyalty-book'])$(id).onchange=update;
$('refresh').onclick=refresh;
$('claim-panel').hidden=!giftValid;
$('claim').onclick=async()=>{if(!giftValid||!user||claimDone)return;const seq=epoch;$('claim').disabled=true;$('claim-status').textContent='Проверяем подарок…';try{const r=await sb.rpc('shop_claim',{p_code:gift});if(seq!==epoch)return;if(r.error||!r.data?.book_id)throw new Error(r.data?.error||'Не удалось принять подарок.');claimDone=true;$('claim-status').replaceChildren(node('span','Подарок принят. '));const a=node('a','Начать чтение');a.href='./#/book/'+Number(r.data.book_id);$('claim-status').append(a);history.replaceState(null,'',location.pathname+location.search);await refresh();$('claim').disabled=true;}catch(e){if(seq===epoch){$('claim-status').textContent=e.message;$('claim').disabled=false;}}};
if(q.has('paid')||q.has('payfail')){$('return-status').hidden=false;$('return-status').textContent=q.has('payfail')?'Оплата не завершена. Вы можете повторить покупку.':'Платёж ожидает подтверждения. Обновите статус подарков, чтобы получить ссылку.';}
(async()=>{if(!sb)throw new Error('Не удалось загрузить оплату.');const r=await sb.from('books').select('id,title,price,access_enabled').eq('access_enabled',true).order('title');if(r.error)throw r.error;books=(r.data||[]).filter(b=>Number.isSafeInteger(Number(b.id))&&Number(b.price)>0);catalog();await refresh();sb.auth.onAuthStateChange((event,session)=>{if(event==='SIGNED_OUT'||session?.user?.id!==user?.id){++epoch;personal=null;user=null;$('gifts').replaceChildren();$('claim-status').replaceChildren();$('loyalty').textContent='Проверяем аккаунт…';$('claim').disabled=true;update();setTimeout(refresh,0);}});})().catch(()=>{$('account').textContent='Не удалось загрузить предложения. Проверьте подключение и обновите страницу.';});
