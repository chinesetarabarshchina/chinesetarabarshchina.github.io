// ══════════════════════════════════════════════════════════
// КОНФИГ SUPABASE — вставь свои значения из Settings → API
// ══════════════════════════════════════════════════════════
const SUPABASE_URL = 'https://dytcthyberbwhnyyiadg.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR5dGN0aHliZXJid2hueXlpYWRnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYxMDY0MjIsImV4cCI6MjA5MTY4MjQyMn0.kvEl7LTjx0YEsZ0BYaZSOKjyig8JaByqE7KRe6Fv9BM';
// ADMIN_EMAIL removed from client for security — role is checked from DB only

// Сохраняем токены из хэша ДО того как Supabase их очистит
let _recoveryToken = null;
(function(){
  try{
    const h = new URLSearchParams(window.location.hash.replace('#',''));
    const type = h.get('type');
    const at = h.get('access_token');
    const rt = h.get('refresh_token');
    if((type==='recovery') && at){
      _recoveryToken = at;
      // Устанавливаем сессию сразу через fetch — без ожидания Supabase JS
      sessionStorage.setItem('_recoveryAt', at);
      sessionStorage.setItem('_recoveryRt', rt||'');
    }
  }catch(_){}
})();
/* RLS: administrative writes require server-verified administrator privileges. */
// ══════════════════════════════════════════════════════════

function onSiteDomReady(fn){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fn,{once:true});else setTimeout(fn,0);}
const { createClient } = window.supabase;
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    // Кастомный storage: пробует localStorage, при неудаче — sessionStorage (инкогнито)
    storage: (function(){
      // Use the same storage for the SDK and direct REST requests.
      const memory=new Map();
      for(const name of ['localStorage','sessionStorage']){
        try{const store=window[name];store.setItem('_sbtest','1');store.removeItem('_sbtest');return store;}catch(_){}
      }
      return {getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
    })()
  }
});
// Сбрасываем старый кэш если ключ изменился
try {
  const savedKey = localStorage.getItem('_sbKey');
  if (savedKey !== SUPABASE_ANON_KEY.slice(-16)) {
    localStorage.removeItem('_siteCache');
    localStorage.setItem('_sbKey', SUPABASE_ANON_KEY.slice(-16));
  }
} catch(_) {}

// ═══ ТГ-СОВМЕСТИМЫЕ ДИАЛОГИ ══════════════════
(function(){
  const tg = window.Telegram && window.Telegram.WebApp;
  if(!tg) return;
  window._tgAlert = function(msg){ try{ tg.showAlert(msg); }catch(e){ console.warn(msg); } };
  window._tgConfirm = function(msg, cb){ try{ tg.showConfirm(msg, cb); }catch(e){ cb(window.confirm(msg)); } };
})();
function _alert(msg){ if(window._tgAlert){ window._tgAlert(msg); } else { alert(msg); } }
function _confirm(msg){ return window.confirm(msg); }
function _confirmAsync(msg, cb){
  if(window._tgConfirm){ window._tgConfirm(msg, cb); }
  else { cb(confirm(msg)); }
}

// ═══ СОСТОЯНИЕ ════════════════════════════════
const _cache={comments:{},users:{}};
let currentUser=null, currentBookId=null, currentChapIdx=0;
let _navAuthState='loading', _authRetryBusy=false, _authRevision=0;
function authFailure(message='Не удалось проверить аккаунт. Повторите проверку подключения.'){
  if(currentUser)return;
  _navAuthState='error';renderNav();
  const btn=document.querySelector('#login-form .btn-plain.filled');
  if(btn){btn.disabled=false;btn.textContent='Войти';}
  const msg=document.getElementById('login-msg');
  if(document.getElementById('auth-modal')?.classList.contains('active'))showMsg(msg,message,'error');
}
async function authDeadline(promise,ms=15000){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Таймаут подключения')),ms);})]);}
  finally{clearTimeout(timer);}
}
function isExpiredSessionError(error){return ['refresh_token_not_found','refresh_token_already_used','session_not_found','session_expired'].includes(error?.code)||error?.name==='AuthSessionMissingError';}
async function retryAccountCheck(){
  if(_authRetryBusy||currentUser)return;
  _authRetryBusy=true;_navAuthState='loading';renderNav();
  const revision=_authRevision;
  try{
    const {data,error}=await authDeadline(sb.auth.getSession());
    if(error)throw error;
    if(revision!==_authRevision)return;
    const session=data?.session||null;
    _liveAccessToken=session;
    await handleAuthChange('RETRY_SESSION',session,++_authRevision);
  }catch(e){
    if(!currentUser&&revision===_authRevision){
      if(isExpiredSessionError(e)){
        // Supabase discards non-retryable refresh tokens itself. Do not clear other sessions or retry forever.
        _liveAccessToken=null;
        await handleAuthChange('SIGNED_OUT',null,++_authRevision);
        if(!currentUser){openAuthModal('login');showMsg(document.getElementById('login-msg'),'Срок действия сессии истёк. Войдите снова.','error');}
      }else authFailure();
    }
  }
  finally{_authRetryBusy=false;if(!currentUser&&_navAuthState==='loading')authFailure();}
}
let editingChapterId=null, editingBookId=null, editingBlogId=null;
const _navStack=[];

// ═══ НАСТРОЙКИ РИДЕРА ════════════════════════
let RS={ fontSize:18, lineHeight:2.05, fontFamily:'serif' };
try{ const s=JSON.parse((localStorage.getItem('rs'))||'{}'); Object.assign(RS,s); }catch(e){}

// ═══ УТИЛИТЫ ═════════════════════════════════
// строка для onclick="f('...')": сначала экранируем для JS, потом для HTML
function jsq(v){ return esc(String(v==null?'':v).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/[\r\n\u2028\u2029]/g,' ')); }
// безопасный адрес картинки: только https и data:image
function safeImg(u){ u=String(u||''); return /^(https:\/\/|data:image\/(png|jpe?g|gif|webp);base64,)/i.test(u)?esc(u):''; }
function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
function showMsg(el,txt,type){if(!el)return;const d=document.createElement('div');d.className='msg '+(['error','success'].includes(type)?type:'');d.textContent=String(txt??'');el.replaceChildren(d);if(type!=='error'){setTimeout(()=>{if(d.parentNode===el)d.remove();},5000);}}
function getData(k,d){return(k in _cache)?_cache[k]:d;}

// ═══ ГАРАНТИЯ СЕССИИ перед запросами к БД ════════════════════
// Только читает из storage — без сетевых запросов
async function ensureSession(){
  const token = _getStoredToken();
  if(!token) return null;
  // Возвращаем минимальный объект сессии нужный для совместимости
  return { access_token: token };
}

// ═══ ПРЯМЫЕ FETCH ЗАПРОСЫ К SUPABASE (обход Supabase JS клиента) ══════
// Читает access_token из localStorage без сетевого запроса
let _liveAccessToken=null;
function _getStoredToken(){
  if(_liveAccessToken&&(!_liveAccessToken.expires_at||_liveAccessToken.expires_at*1000>Date.now()))return _liveAccessToken.access_token;
  const key='sb-'+SUPABASE_URL.split('//')[1].split('.')[0]+'-auth-token';
  for(const name of ['localStorage','sessionStorage']){
    try{
      const raw=window[name].getItem(key);if(!raw)continue;
      const p=JSON.parse(raw),s=p.access_token?p:p.session;
      if(s?.access_token&&(!s.expires_at||s.expires_at*1000>Date.now()))return s.access_token;
    }catch(_){}
  }
  return null;
}

async function sbFetch(path, options={}){
  try{return await sbFetchInner(path,options);}catch(e){return {data:null,error:{message:e?.message||'Ошибка подключения',code:'NETWORK'}};}
}
async function sbFetchInner(path, options={}){
  // Сначала пробуем токен из storage (без сети)
  let token = _getStoredToken() || SUPABASE_ANON_KEY;
  const url = SUPABASE_URL + '/rest/v1/' + path;
  const res = await fetch(url, {
    ...options,
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...(options.headers||{})
    }
  });
  // Если 401 — токен устарел, пробуем рефреш и повтор
  if(res.status===401){
    try{
      const {data:d}=await sb.auth.refreshSession();
      if(d&&d.session&&d.session.access_token){
        token=d.session.access_token;
        const res2=await fetch(url,{...options,headers:{'apikey':SUPABASE_ANON_KEY,'Authorization':'Bearer '+token,'Content-Type':'application/json',...(options.headers||{})}});
        if(!res2.ok){const e=await res2.json().catch(()=>({message:res2.statusText}));return{data:null,error:{message:e.message,code:String(res2.status)}};}
        const d2=res2.status===204?null:await res2.json().catch(()=>null);
        return{data:d2,error:null};
      }
    }catch(_){}
    const err=await res.json().catch(()=>({message:'Unauthorized',code:'401'}));
    return{data:null,error:{message:err.message||'Unauthorized',code:'401'}};
  }
  if(!res.ok){
    const err = await res.json().catch(()=>({message:res.statusText,code:String(res.status)}));
    return {data:null, error:{message:err.message||res.statusText, code:String(err.code||res.status)}};
  }
  const data = res.status===204 ? null : await res.json().catch(()=>null);
  return {data, error:null};
}
async function sbSelect(table, query=''){
  return sbFetch(table+'?'+query);
}
async function sbInsert(table, row){
  return sbFetch(table+'?select=id,book_id,title,order,date,publish_at,created_at', {
    method:'POST',
    prefer:'return=representation',
    headers:{'Prefer':'return=representation'},
    body: JSON.stringify(row)
  });
}
async function sbUpdate(table, row, eqField, eqVal){
  const sel = table==='chapters' ? '&select=id,book_id,title,order,date,publish_at,created_at' : (table==='books' ? '&select='+BOOK_COLS : '');
  return sbFetch(table+'?'+eqField+'=eq.'+encodeURIComponent(eqVal)+sel, {
    method:'PATCH',
    prefer:'return=representation',
    headers:{'Prefer':'return=representation'},
    body: JSON.stringify(row)
  });
}
async function sbDelete(table, eqField, eqVal){
  return sbFetch(table+'?'+eqField+'=eq.'+encodeURIComponent(eqVal), {method:'DELETE'});
}

const CHAPTER_META_COLS='id,book_id,title,order,date,publish_at,created_at';
function publicChapterMeta(row){const out={};for(const k of CHAPTER_META_COLS.split(','))if(Object.hasOwn(row,k))out[k]=row[k];return out;}
function publicBookMeta(row){const out={};for(const k of BOOK_COLS.split(','))if(Object.hasOwn(row,k))out[k]=row[k];return out;}
function getChapters(bookId){
  const chapters=getData('chapters',[]);
  const adm=currentUser&&currentUser.role==='admin';
  const arr=chapters.filter(c=>String(c.book_id)===String(bookId)&&(adm||!isScheduled(c)));
  return arr.sort((a,b)=>(a.order||0)-(b.order||0)||(String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0));
}

function isScheduled(ch){ return !!(ch&&ch.publish_at&&new Date(ch.publish_at).getTime()>Date.now()); }
const SITE_TZ='Europe/Moscow';
function fmtDateTime(iso){if(!iso)return '';const d=new Date(iso);return Number.isFinite(d.getTime())?d.toLocaleString('ru-RU',{timeZone:SITE_TZ,day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'})+' МСК':'';}
function toLocalInput(iso){if(!iso)return '';const d=new Date(iso);return Number.isFinite(d.getTime())?new Date(d.getTime()+10800000).toISOString().slice(0,16):'';}
function moscowInputToIso(value){if(!value)return null;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw new Error('Некорректная дата (МСК)');const d=new Date(value+':00+03:00');if(!Number.isFinite(d.getTime())||toLocalInput(d.toISOString())!==value)throw new Error('Некорректная дата (МСК)');return d.toISOString();}
function moscowDay(value=new Date()){return new Date(new Date(value).getTime()+10800000).toISOString().slice(0,10);}
function moscowDateLabel(value=new Date()){return new Date(value).toLocaleDateString('ru-RU',{timeZone:SITE_TZ,day:'numeric',month:'long',year:'numeric'}).replace(/\s*г\.?$/,'');}
// ═══ ЗАГРУЗКА ДАННЫХ ═════════════════════════
// access_code больше не запрашивается — проверка идёт через RPC check_book_code
const BOOK_COLS_BASE='id,badge,title,author,genre,meta,tags,desc,cover,access_enabled,price';
const BOOK_COLS=BOOK_COLS_BASE+',free_chapters,translator';
function translatorCredit(b,compact=false){
  const nick=String(b?.translator||'').trim();
  return nick?'<div class="translator-credit'+(compact?' compact':'')+'"><span>Переводчик:</span> '+esc(nick)+'</div>':'';
}
let _failedSiteParts=null;
function showLoadError(err,parts=null){
  const el=document.getElementById('global-err');if(!el)return;
  const outdated=/permission denied|42501|PGRST20[245]/i.test(String(err));
  const labels={books:'произведения',chapters:'оглавления',posts:'блог',texts:'тексты интерфейса'};
  const names=parts?.map(p=>labels[p]).filter(Boolean).join(', ');
  const msg=document.createElement('span');
  msg.textContent=names?'Не удалось обновить: '+names+'. Сохранённые данные могут быть неактуальны.':'Не удалось обновить данные сайта. Проверьте подключение.';
  if(outdated)msg.textContent+=' Возможно, требуется обновление приложения.';
  const retry=document.createElement('button');retry.type='button';retry.textContent='Повторить';retry.onclick=()=>loadSiteData(true);
  el.replaceChildren(msg,retry);
  if(outdated){const update=document.createElement('button');update.type='button';update.textContent='Обновить приложение';update.onclick=()=>window.refreshSiteApp();el.appendChild(update);}
  el.style.display='flex';
}
function hideLoadError(){ const el=document.getElementById('global-err'); if(el) el.style.display='none'; }
let _firstLoad=true, _routed=false, _chapterCatalogStatus='loading';
// ═══ ССЫЛКИ НА КНИГИ И ГЛАВЫ (#/book/1/ch/ID) ═══
function bookUrl(bookId){ return location.pathname+location.search+'#/book/'+bookId; }
function chapterUrl(bookId,chId){ return bookUrl(bookId)+'/ch/'+encodeURIComponent(chId); }
function baseUrl(){ return location.pathname+location.search; }
function routeFromHash(chaptersReady=true){
  const m=(location.hash||'').match(/^#\/book\/(\d+)(?:\/ch\/(.+))?$/);
  if(!m || (m[2]&&!chaptersReady)) return false;
  const bookId=Number(m[1]);
  if(!getData('books',[]).some(b=>String(b.id)===String(bookId))) return false;
  _navStack.length=0;
  if(m[2]){
    let chId;try{chId=decodeURIComponent(m[2]);}catch(_){return false;}
    const idx=getChapters(bookId).findIndex(c=>String(c.id)===chId);
    if(idx>=0){ currentBookId=bookId; _navStack.push({type:'main'}); openChapter(bookId,idx); return true; }
  }
  openBookDetail(bookId);
  return true;
}
function tryInitialBookRoute(chaptersReady){
  if(_routed)return;
  try{if(routeFromHash(chaptersReady))_routed=true;}catch(e){console.warn('Invalid link',e);}
}
function openChapterById(bookId,chId){
  const idx=getChapters(bookId).findIndex(c=>String(c.id)===String(chId));
  _navStack.length=0;
  if(idx<0){ openBookDetail(bookId); return; }
  _navStack.push({type:'main'}); openChapter(bookId,idx);
}
async function shareChapter(bookId,chId,title){
  const url=location.origin+chapterUrl(bookId,chId);
  try{ if(navigator.share){ await navigator.share({title:title,url:url}); return; } }catch(_){ return; }
  try{ await navigator.clipboard.writeText(url); _alert('Ссылка скопирована'); }
  catch(_){ prompt('Скопируйте ссылку:',url); }
}
let _siteLoading=false;
async function loadSiteData(retryOnly=false){
  if(_siteLoading)return;
  _siteLoading=true;
  const targets=retryOnly&&_failedSiteParts?.length?new Set(_failedSiteParts):new Set(['books','chapters','posts','texts']);
  // Cached public metadata is displayed immediately, then refreshed.
  try {
    const cached = localStorage.getItem('_siteCache');
    if(cached){
      const val = JSON.parse(cached);
      if(val && Array.isArray(val.books) && !getData('books',[]).length){
        // A pre-upgrade cache must not bring obsolete homepage copy back.
        const {home_quote,home_desc,about_p1,about_p2,about_genres}=val;
        // Never restore protected text, image fields, access codes or old private/account data.
        const catalog={books:val.books.filter(x=>x&&typeof x==='object').map(publicBookMeta),chapters:Array.isArray(val.chapters)?val.chapters.filter(x=>x&&typeof x==='object').map(publicChapterMeta):[],blog_posts:Array.isArray(val.blog_posts)?val.blog_posts:[]};
        Object.assign(_cache,catalog);
        try{localStorage.setItem('_siteCache',JSON.stringify({...catalog,copy_version:val.copy_version,home_quote,home_desc,about_p1,about_p2,about_genres}));}catch(_){}
        if(val.copy_version===2)Object.assign(_cache,{home_quote,home_desc,about_p1,about_p2,about_genres});
        renderWorksGrid(); renderBlogPosts(); applyTexts();
        hideLoading();
      }
    }
  } catch(_){ try{localStorage.removeItem('_siteCache');}catch(__){} }

  // Всегда грузим свежее из Supabase
  // Public metadata only. Protected text and images are served exclusively through authorized RPCs.
  try {
    const anon = SUPABASE_ANON_KEY;
    // Catalog metadata is public; do not make catalog loading depend on a session token.
    const h = {'apikey':anon,'Authorization':'Bearer '+anon};

    // Загружаем каждую таблицу независимо — ошибка одной не ломает остальные
    const safeFetch = async (url, extraHeaders) => {
      let lastErr='Сеть недоступна';
      for(let attempt=0;attempt<2;attempt++){
        const ctrl=typeof AbortController!=='undefined'?new AbortController():null;
        let timer;
        try{
          const request=async()=>{
            const r=await fetch(url,{headers:Object.assign({},h,extraHeaders||{}),signal:ctrl?.signal,cache:'no-store'});
            const d=await r.json().catch(()=>null);
            if(r.ok&&Array.isArray(d))return {data:d,error:null};
            return {data:null,error:String(d?.message||d?.error||('HTTP '+r.status)),status:r.status};
          };
          const result=await Promise.race([request(),new Promise((_,reject)=>{timer=setTimeout(()=>{ctrl?.abort();reject(new Error('Таймаут подключения'));},attempt?16000:10000);})]);
          if(result.data)return result;
          lastErr=result.error;
          if(result.status>=400&&result.status<500&&![408,429].includes(result.status))break;
        }catch(e){lastErr=e?.message||'Ошибка сети';}
        finally{clearTimeout(timer);}
        if(!attempt)await new Promise(r=>setTimeout(r,350));
      }
      return {data:null,error:lastErr};
    };
    // Sequential pagination avoids large parallel bursts in restricted WebViews.
    const fetchAllChapters=async()=>{
      const all=[],pageSize=500;
      for(let offset=0;offset<100000;offset+=pageSize){
        const res=await safeFetch(SUPABASE_URL+'/rest/v1/chapters?select='+CHAPTER_META_COLS+'&order=order,id&limit='+pageSize+'&offset='+offset);
        if(res.error)return {data:null,error:res.error};
        all.push(...res.data);
        if(res.data.length<pageSize)return {data:all,error:null};
      }
      return {data:null,error:'Список глав слишком большой'};
    };

    const skip={data:null,error:null,skipped:true};
    const booksP=targets.has('books')?safeFetch(SUPABASE_URL+'/rest/v1/books?select='+BOOK_COLS+'&order=id'):Promise.resolve(skip);
    // книги отрисовываем, как только пришли — не ждём главы и блог
    booksP.then(res=>{
      if(res.data){ _cache['books']=res.data; renderWorksGrid(); if(_firstLoad){ _firstLoad=false; hideLoading(); } tryInitialBookRoute(false); }
    });
    const [booksRes, chaptersRes, postsRes, textsRes] = await Promise.all([
      booksP,
      targets.has('chapters')?fetchAllChapters():Promise.resolve(skip),
      targets.has('posts')?safeFetch(SUPABASE_URL+'/rest/v1/blog_posts?select=*&order=id.desc'):Promise.resolve(skip),
      targets.has('texts')?safeFetch(SUPABASE_URL+'/rest/v1/site_texts?select=*&limit=1'):Promise.resolve(skip),
    ]);
    const results={books:booksRes,chapters:chaptersRes,posts:postsRes,texts:textsRes};
    _failedSiteParts=Object.keys(results).filter(k=>results[k].error);
    if(_failedSiteParts.length)showLoadError(_failedSiteParts.map(k=>results[k].error).join('; '),_failedSiteParts);else hideLoadError();
    if(booksRes.error&&(!getData('books',[]).length||(/^#\/book\/(\d+)/.test(location.hash)&&!getData('books',[]).some(b=>String(b.id)===location.hash.match(/^#\/book\/(\d+)/)[1])))){
      try{
        const r=await fetch('public-catalog.json',{cache:'no-cache'});
        if(r.ok){const snapshot=await r.json();if(Array.isArray(snapshot.books)){const byId=new Map(getData('books',[]).map(b=>[String(b.id),b]));for(const b of snapshot.books){if(!byId.has(String(b.id)))byId.set(String(b.id),publicBookMeta(b));}_cache['books']=Array.from(byId.values());showLoadError('Показан резервный каталог. Чтение требует подключения.',_failedSiteParts);}}
      }catch(_){}
    }

    if(booksRes.data) {
      _cache['books'] = booksRes.data;
    }
    if(booksRes.error) {
      console.error('❌ books load error:', booksRes.error, '— проверь RLS политики в Supabase!');
    }

    if(!chaptersRes.skipped)_chapterCatalogStatus=chaptersRes.data?'ready':'error';
    if(chaptersRes.data) {
      _cache['chapters'] = chaptersRes.data;
    } else if(chaptersRes.error) {
      console.error('chapters load error:', chaptersRes.error);
    }

    if(postsRes.data) {
      _cache['blog_posts'] = postsRes.data;
    } else if(postsRes.error) {
      console.error('blog_posts load error:', postsRes.error);
    }

    const textsData = textsRes.data && textsRes.data[0];
    if(textsData){
      for(const key of Object.keys(SITE_TEXT_DEFAULTS))_cache[key]=typeof textsData[key]==='string'&&textsData[key].trim()?textsData[key]:SITE_TEXT_DEFAULTS[key];
    }

    if(!booksRes.error&&!chaptersRes.error&&getData('books',[]).length&&_chapterCatalogStatus==='ready')try{ localStorage.setItem('_siteCache', JSON.stringify({
      books:_cache['books']||[], chapters:_cache['chapters']||[], blog_posts:_cache['blog_posts']||[],
      copy_version:2,home_quote:siteText('home_quote'),home_desc:siteText('home_desc'),
      about_p1:siteText('about_p1'),about_p2:siteText('about_p2'),about_genres:siteText('about_genres')
    })); localStorage.setItem('_siteCacheTs', Date.now()); }catch(_){}

    renderWorksGrid(); renderBlogPosts(); applyTexts(); renderSaved();
    if(document.getElementById('page-admin').classList.contains('active')){
      renderAdminChapters();renderAdminBooks();renderAdminBlogList();renderAdminComments();
    }
    if(document.getElementById('page-book').classList.contains('active')&&currentBookId!==null){
      const book=getData('books',[]).find(b=>String(b.id)===String(currentBookId));
      if(book)renderBookHeader(book);
      renderChaptersList(currentBookId);
    }
  } catch(err){
    _failedSiteParts=Array.from(targets);
    if(targets.has('chapters'))_chapterCatalogStatus='error';
    console.error('Supabase load error:', err);
    showLoadError(err?.message||'Ошибка подключения');
  } finally { _siteLoading=false; }

  if(_firstLoad){ _firstLoad=false; hideLoading(); }
  if(!getData('books',[]).length)renderWorksGrid();
  if(currentUser)loadNotifs();
  tryInitialBookRoute(_chapterCatalogStatus==='ready'||getData('chapters',[]).length>0);
  if(!_cache['comments']) _cache['comments']={};
  if(!_cache['users']) _cache['users']={};
}

// ═══ ЗАГРУЗКА ЭКРАНА ══════════════════════════
function hideLoading(){
  const el=document.getElementById('loading-screen');
  if(!el||el._hiding)return;
  el._hiding=true;
  // Preserve the currently rendered opacity before cancelling CSS auto-hide.
  // Never bring an already hidden splash back to the screen.
  const style=getComputedStyle(el);
  if(style.display==='none'){el.remove();return;}
  const opacity=Number.parseFloat(style.opacity);
  if(!Number.isFinite(opacity)||opacity<=0.01){el.remove();return;}
  el.style.opacity=String(opacity);
  el.style.animation='none';
  el.style.pointerEvents='none';
  el.style.transition='opacity 0.25s ease';
  void el.offsetWidth;
  el.style.opacity='0';
  setTimeout(()=>el.remove(),300);
}
(function(){
  const phrases = ['Открываем свиток...','Листаем страницы...','Загружаем переводы...','Почти готово...','故事已开始...'];
  let i = 0;
  const iv = setInterval(()=>{
    i++;
    const el = document.getElementById('ls-status-text');
    if(!el){ clearInterval(iv); return; }
    if(i < phrases.length){
      el.style.opacity='0';
      setTimeout(()=>{ el.textContent = phrases[i]; el.style.opacity='1'; }, 200);
    } else { clearInterval(iv); }
  }, 1100);
})();

// ═══ AUTH ══════════════════════════════════════
// Вход через Google: кнопки показываются сами, только когда Google включён в Supabase
async function googleLogin(){
  try{
    const {error}=await sb.auth.signInWithOAuth({provider:'google', options:{redirectTo:location.origin+location.pathname}});
    if(error) throw error;
  }catch(e){
    const m=document.getElementById('login-msg');
    if(m) showMsg(m,'Не удалось войти через Google: '+(e.message||String(e)),'error');
  }
}
(async function(){
  try{
    const r=await fetch(SUPABASE_URL+'/auth/v1/settings',{headers:{apikey:SUPABASE_ANON_KEY}});
    const j=await r.json();
    if(j && j.external && j.external.google){
      ['g-wrap-login','g-wrap-reg'].forEach(function(id){ const el=document.getElementById(id); if(el) el.style.display='block'; });
    }
  }catch(_){}
})();
async function doLogin(){
  const email=document.getElementById('login-email').value.trim();
  const pass=document.getElementById('login-password').value;
  const msg=document.getElementById('login-msg');
  if(!email||!pass){showMsg(msg,'Заполните все поля.','error');return;}
  // Блокируем кнопку и показываем loading
  const btn=document.querySelector('#login-form .btn-plain.filled');
  if(btn){btn.disabled=true;btn.textContent='Входим...';}
  msg.innerHTML='';
  try{
    // Do not clear the stored session or launch a second password request on timeout.
    const {error} = await authDeadline(sb.auth.signInWithPassword({email,password:pass}),20000);
    if(error){
      console.error('login error:', error);
      let msg_text = 'Ошибка: '+error.message;
      if(error.message.includes('Invalid') || error.message.includes('invalid') || error.message.includes('credentials')) msg_text='Неверный email или пароль.';
      if(error.message.includes('Email not confirmed')) msg_text='Email не подтверждён. Проверьте почту или обратитесь к администратору.';
      if(error.message.includes('Too many')) msg_text='Слишком много попыток. Подождите минуту.';
      showMsg(msg, msg_text, 'error');
    } else {
      // Успех — кнопку не сбрасываем, модал закроется через onAuthStateChange
      if(!currentUser)msg.innerHTML='<div class="msg success">✓ Вход выполнен! Загрузка...</div>';
    }
  }catch(e){showMsg(msg,'Не удалось завершить вход. Проверьте подключение и повторите проверку аккаунта.','error');}
  finally{
    if(btn){btn.disabled=false;btn.textContent='Войти';}
  }
}
async function doForgotPassword(){
  const email = document.getElementById('login-email').value.trim();
  const msg = document.getElementById('forgot-msg');
  if (!email) { msg.innerHTML='<span style="color:var(--red);font-size:0.88rem">Введите email выше.</span>'; return; }
  const {error} = await sb.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname + '?mode=resetPassword'
  });
  if(error) msg.innerHTML='<span style="color:var(--red);font-size:0.88rem">Ошибка: '+esc(error.message)+'</span>';
  else msg.innerHTML='<span style="color:var(--success);font-size:0.88rem">Письмо отправлено! Проверьте почту.</span>';
}
async function doRegister(){
  const nick=document.getElementById('reg-nickname').value.trim();
  const email=document.getElementById('reg-email').value.trim();
  const pass=document.getElementById('reg-password').value;
  const msg=document.getElementById('register-msg');
  if(!nick||!email||!pass){showMsg(msg,'Заполните все поля.','error');return;}
  if(pass.length<6){showMsg(msg,'Пароль — минимум 6 символов.','error');return;}
  const btn=document.querySelector('#register-form .btn-plain.filled');
  if(btn){btn.disabled=true;btn.textContent='Создаём аккаунт...';}
  try{
    const {data, error} = await sb.auth.signUp({email, password:pass, options:{data:{nickname:nick}}});
    if(error){
      showMsg(msg,error.message.includes('already')? 'Email уже зарегистрирован.':'Ошибка: '+error.message,'error');
      return;
    }
    if(data.user){
      const {error:upsertErr} = await sb.from('users').upsert({id:data.user.id, email, nickname:nick, role:'user', banned:false});
      if(upsertErr) console.warn('users upsert warning:', upsertErr.message);
      if(data.session){
        showMsg(msg,'Добро пожаловать!','success');
      } else {
        showMsg(msg,'Аккаунт создан! Проверьте почту и перейдите по ссылке, затем войдите.','success');
      }
    } else if(!error){
      showMsg(msg,'Что-то пошло не так. Попробуйте ещё раз.','error');
    }
  }finally{
    if(btn){btn.disabled=false;btn.textContent='Создать аккаунт';}
  }
}
function clearStoredSession(){
  const key='sb-'+SUPABASE_URL.split('//')[1].split('.')[0]+'-auth-token';
  _liveAccessToken=null;
  ['localStorage','sessionStorage'].forEach(name=>{try{const st=window[name];
    Object.keys(st).forEach(k=>{ if(k===key||k.startsWith(key)||k.startsWith('sb-')&&k.includes('auth')) st.removeItem(k); });
  }catch(_){} });
}
async function logout(){
  window.OfflineLibrary?.invalidate(null);
  closePrivateChat();
  // Закрываем все Realtime каналы перед выходом
  if(_commentsChannel){try{sb.removeChannel(_commentsChannel);}catch(_){} _commentsChannel=null;}
  if(_forumChannel){try{sb.removeChannel(_forumChannel);}catch(_){} _forumChannel=null;}
  if(typeof _chaptersNotifChannel!=='undefined'&&_chaptersNotifChannel){try{sb.removeChannel(_chaptersNotifChannel);}catch(_){} _chaptersNotifChannel=null;}
  try{
    await Promise.race([ sb.auth.signOut({scope:'local'}), new Promise(res=>setTimeout(res,3000)) ]);
  }catch(e){ console.warn('signOut:',e); }
  clearStoredSession();
  clearTimeout(_posDbTimer);clearTimeout(_posTimer);_posChapter=null;_replyNotifs=[];_notifs=[];closeAccessModal();
  currentUser=null; _cache['subs']=[]; _cache['rp']={};_cache['access']=[];_cache['access_uid']=null;
  dmAuthChanged('');resetNotifIdentity();
  _navAuthState='ready';renderNav(); showAdminBars(false); renderSaved(); renderWorksGrid();
  const fbtn=document.getElementById('forum-new-btn'); if(fbtn)fbtn.style.display='none';
  showPage('main'); showSection('home');
}

// Слушаем изменения сессии
sb.auth.onAuthStateChange((event, session) => {
  _liveAccessToken=session||null;
  if(event==='SIGNED_OUT'||session?.user?.id)window.OfflineLibrary?.invalidate(session?.user?.id||null);
  setTimeout(()=>dmAuthChanged(dmIdentity()),0);
  // ВАЖНО: никаких await к Supabase прямо в колбэке — иначе вход/выход зависают навсегда
  const revision=++_authRevision;
  setTimeout(()=>{if(revision===_authRevision)handleAuthChange(event,session,revision).catch(()=>{if(revision===_authRevision)authFailure();});},0);
});
async function handleAuthChange(event, session, revision=_authRevision){
  // PASSWORD_RECOVERY — сохраняем токен в памяти для doResetPassword
  if(event === 'PASSWORD_RECOVERY') {
    if(session && session.access_token){
      _recoveryToken = session.access_token;
      try{sessionStorage.setItem('_recoveryAt', session.access_token);}catch(_){}
    }
    document.getElementById('reset-password-modal').classList.add('active');
    return;
  }
  // TOKEN_REFRESHED — токен обновился, просто обновляем uid в currentUser чтобы запросы не падали
  if(event === 'TOKEN_REFRESHED'||event === 'MFA_CHALLENGE_VERIFIED') {
    if(session?.user?.id===currentUser?.uid)return;
    // A changed identity needs the full profile reload, not a UID mutation.
  }

  if(session && session.user){
    // При INITIAL_SESSION если currentUser уже установлен — не перерисовываем лишний раз
    if(event === 'INITIAL_SESSION' && currentUser && currentUser.uid === session.user.id) return;

    const u = session.user;
    if(currentUser?.uid!==u.id){
      resetProfilePasswordForm();
      clearTimeout(_posDbTimer);clearTimeout(_posTimer);_posChapter=null;_cache['rp']={};_cache['subs']=[];_replyNotifs=[];_notifs=[];closeAccessModal();
      currentUser=null;_cache['access']=[];_cache['access_uid']=null;
      _navAuthState='loading';renderSaved();renderNav();showAdminBars(false);
      if(['chapter','admin','profile','forum-thread'].some(p=>document.getElementById('page-'+p)?.classList.contains('active')))showPageRaw('main');
    }
    const readProfile=async()=>{
      const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),15000);
      try{return await sb.from('users').select('*').eq('id',u.id).abortSignal(ctrl.signal).maybeSingle();}
      finally{clearTimeout(timer);}
    };
    let {data:profile,error:profileError}=await readProfile();
    if(revision!==_authRevision||_liveAccessToken?.user?.id!==u.id)return;
    if(profileError){authFailure('Не удалось загрузить профиль. Повторите проверку аккаунта.');return;}
    // Если профиля нет — создаём (первый вход после регистрации)
    if(!profile){
      const nick = u.user_metadata?.nickname || (u.app_metadata?.provider==='google' ? 'Читатель'+String(u.id).slice(0,4) : u.email.split('@')[0]);
      // Never overwrite an existing profile (especially its role) during a concurrent login.
      const created=await authDeadline(sb.from('users').upsert({id:u.id,email:u.email,nickname:nick,role:'user',banned:false},{onConflict:'id',ignoreDuplicates:true}));
      if(revision!==_authRevision||_liveAccessToken?.user?.id!==u.id)return;
      if(created.error){authFailure('Не удалось создать профиль. Повторите проверку аккаунта.');return;}
      const res=await readProfile();
      if(revision!==_authRevision||_liveAccessToken?.user?.id!==u.id)return;
      if(res.error||!res.data){authFailure('Не удалось загрузить профиль. Повторите проверку аккаунта.');return;}
      profile = res.data;
    }
    if(profile && profile.banned){ await sb.auth.signOut(); _alert('Ваш аккаунт заблокирован.'); return; }
    const isAdmin = profile && profile.role === 'admin';
    currentUser = {
      uid: u.id,
      email: u.email,
      nickname: profile ? profile.nickname : (u.user_metadata?.nickname || u.email),
      role: isAdmin ? 'admin' : (profile ? profile.role : 'user'),
      avatar: profile ? profile.avatar : null
    };
    _cache['saved_'+currentUser.uid] = normalizeSaved(profile?.saved);
    _cache['rp'] = normalizeReaderProgress(profile?.read_progress);
    _cache['subs'] = (profile && Array.isArray(profile.subscriptions)) ? profile.subscriptions : [];
    // Profile and role are verified; navigation must not wait for offline sync.
    _navAuthState='ready';closeAuthModal();renderNav();showAdminBars(currentUser.role==='admin');
    await loadAccess();
    if(_liveAccessToken?.user?.id!==u.id||currentUser?.uid!==u.id)return;
    await syncOfflineReader(u.id);
    if(_liveAccessToken?.user?.id!==u.id||currentUser?.uid!==u.id)return;
    if(resumeShopLogin())return;
    // Очищаем поля формы входа
    try{document.getElementById('login-password').value='';document.getElementById('login-msg').innerHTML='';}catch(_){}
    renderWorksGrid(); renderBlogPosts(); renderSaved();
    loadNotifs(); dmUpdateBadge(); if(!_chaptersNotifChannel) subscribeChapterNotifs();
    const fbtn = document.getElementById('forum-new-btn');
    if(fbtn) fbtn.style.display = '';
  } else {
    if(_liveAccessToken?.user?.id)return;
    resetProfilePasswordForm();resetAdminMfaSetup();
    if(['chapter','admin','profile','forum-thread'].some(p=>document.getElementById('page-'+p)?.classList.contains('active')))showPageRaw('main');
    clearTimeout(_posDbTimer);clearTimeout(_posTimer);_posChapter=null;_cache['rp']={};_cache['subs']=[];_replyNotifs=[];_notifs=[];closeAccessModal();
    currentUser=null; _cache['access']=[];_cache['access_uid']=null;_navAuthState='ready';renderNav(); showAdminBars(false);
    renderWorksGrid(); renderBlogPosts(); renderSaved();
    const fbtn = document.getElementById('forum-new-btn');
    if(fbtn) fbtn.style.display = 'none';
  }
}

// ═══ ПРОГРЕСС ЧТЕНИЯ ══════════════════════════
function normalizeReaderProgress(value){
 if(!value||typeof value!=='object')return {};
 if(!Array.isArray(value))return value;
 return Object.fromEntries(Object.entries(value).filter(([k,v])=>/^\d+$/.test(k)&&v!==null));
}
function getRP(){const v=_cache['rp'];if(!v||typeof v!=='object'||Array.isArray(v))_cache['rp']=normalizeReaderProgress(v);return _cache['rp'];}
function normalizeSaved(value){return Array.isArray(value)?value.filter(b=>b&&typeof b==='object'&&Number.isSafeInteger(Number(b.id))&&Number(b.id)>0):[];}
function readerStorageKey(base){return currentUser?.uid?base+':'+currentUser.uid:base;}
function readerLocalMap(base){try{const data=JSON.parse(localStorage.getItem(readerStorageKey(base))||'{}');return data&&typeof data==='object'&&!Array.isArray(data)?data:{};}catch(_){return {};}}
async function sendReaderPosition(uid,bookId,entry){
 if(!uid||currentUser?.uid!==uid||!entry?.ch)return false;
 try{
  const {data,error}=await sb.rpc('save_reader_position_exact',{p_book_id:Number(bookId),p_chapter_id:String(entry.ch),p_para:Math.max(0,Math.min(1000000,Math.floor(Number(entry.p)||0))),p_at:Math.floor(Number(entry.t)||Date.now()),p_fraction:Math.round(Math.max(0,Math.min(.99,Number(entry.f)||0))*10000)/10000});
  if(error||!data||currentUser?.uid!==uid)return false;
  const rp=getRP(),key='pos_'+bookId,remote=data[key];
  if(remote&&Number(remote.t)>=Number(rp[key]?.t||0)){rp[key]=remote;rp['last_'+bookId]=data['last_'+bookId];}
  rp[bookId]=Math.max(Number(rp[bookId])||0,Number(data[bookId])||0);_cache['rp']=rp;
  return true;
 }catch(_){return false;}
}
let offlineSyncBusy=false;
async function syncOfflineReader(uid){
 const L=window.OfflineLibrary;if(!L||offlineSyncBusy||currentUser?.uid!==uid||!navigator.onLine)return;
 offlineSyncBusy=true;
 try{
  const {data,error}=await sb.from('users').select('read_progress,banned').eq('id',uid).maybeSingle();
  if(error||!data||data.banned||currentUser?.uid!==uid)return;
  const remote=normalizeReaderProgress(data.read_progress),rp=getRP();
  for(const [k,v] of Object.entries(remote)){
   if(k.startsWith('pos_')){const b=k.slice(4);if(Number(v?.t)>Number(rp[k]?.t||0)){rp[k]=v;rp['last_'+b]=remote['last_'+b]||v.ch;}}
   else if(/^\d+$/.test(k))rp[k]=Math.max(Number(rp[k])||0,Number(v)||0);
  }
  for(const [book,p] of Object.entries(readerLocalMap('_readPos'))){if(currentUser?.uid!==uid)return;if(p?.ch&&Number(p.t)>Number(remote['pos_'+book]?.t||0))await sendReaderPosition(uid,book,p);}
  for(const p of await L.pendingPositions(uid)){
   if(currentUser?.uid!==uid)return;
   const key='pos_'+p.book,entry={ch:p.id,p:p.para||0,f:p.fraction||0,t:p.at};
   if(Number(entry.t)>Number(rp[key]?.t||0)){rp[key]=entry;rp['last_'+p.book]=entry.ch;}
   if(Number(entry.t)>Number(remote[key]?.t||0))await sendReaderPosition(uid,p.book,entry);
  }
  for(const b of await L.list()){
   if(currentUser?.uid!==uid)return;
   const p=getRP()['pos_'+b.id];if(p)await L.importPosition(b.owner,b.id,p);
  }
 }catch(e){console.warn('offline reader sync:',e);}
 finally{offlineSyncBusy=false;}
}
async function markRead(bookId,chapIdx,chId){
  try{const lc=readerLocalMap('_lastCh');lc[bookId]=String(chId);localStorage.setItem(readerStorageKey('_lastCh'),JSON.stringify(lc));}catch(_){}
  if(!currentUser){if(chId!=null&&!readAnchor(bookId,chId)){const st=_posStore();st[bookId]={ch:String(chId),p:0,f:0,t:Date.now()};try{localStorage.setItem(readerStorageKey('_readPos'),JSON.stringify(st));}catch(_){}}return;}
  const uid=currentUser.uid,rp=getRP();
  if(chId==null)return;
  const prior=readAnchor(bookId,chId);
  const entry=prior?{...prior,ch:String(chId),t:Date.now()}:{ch:String(chId),p:0,f:0,t:Date.now()};
  try{const positions=readerLocalMap('_readPos');positions[bookId]=entry;localStorage.setItem(readerStorageKey('_readPos'),JSON.stringify(positions));}catch(_){}
  rp['last_'+bookId]=String(chId);rp['pos_'+bookId]=entry;
  if(!rp[bookId]||rp[bookId]<chapIdx+1) rp[bookId]=chapIdx+1;
  _cache['rp']=rp;
  await sendReaderPosition(uid,bookId,entry);
}
function bookProgress(bookId){
  const total=getChapters(bookId).length;
  const read=Math.max(0,Math.min(Number(getRP()[bookId])||0,total));
  const done=read;
  return {done,read,total,pct:total?Math.round(read/total*100):0};
}

// ═══ БЕЙДЖ «НОВАЯ» ═══════════════════════════
function isNew(ch){
  if(!ch||!ch.date)return false;
  const mo={'января':0,'февраля':1,'марта':2,'апреля':3,'мая':4,'июня':5,
    'июля':6,'августа':7,'сентября':8,'октября':9,'ноября':10,'декабря':11};
  const p=ch.date.trim().split(' ');
  if(p.length<3)return false;
  if(mo[p[1]]===undefined||isScheduled(ch))return false;
  const d=Date.UTC(+p[2],mo[p[1]],+p[0])-10800000;
  const age=Date.now()-d;
  return Number.isFinite(d)&&age>=0&&age<7*86400000;
}

// ═══ АВАТАРКИ ════════════════════════════════
async function loadUserAvatar(uid){
  if(!uid) return null;
  if(_cache['users'][uid]) return _cache['users'][uid].avatar||null;
  const {data:_av} = await sb.rpc('get_avatar',{p_uid:String(uid)});
  const data={avatar:_av||null};
  const av = data ? data.avatar : null;
  _cache['users'][uid]={avatar:av};
  return av;
}

// ═══ ПРОФИЛЬ ══════════════════════════════════
function renderProfile(){
  if(!currentUser){showPage('main');return;}
  document.getElementById('profile-email').value=currentUser.email;
  document.getElementById('profile-nickname').value=currentUser.nickname||'';
  resetProfilePasswordForm();
  const big=document.getElementById('profile-avatar-big');
  big.innerHTML=safeImg(currentUser.avatar)?'<img src="'+safeImg(currentUser.avatar)+'">':esc((currentUser.nickname||currentUser.email||'?')[0].toUpperCase());
  renderAdminMfa();
  renderTranslatorWorkspace();
}
let _adminMfaFactor=null;
function resetAdminMfaSetup(){
  _adminMfaFactor=null;
  const qr=document.getElementById('admin-mfa-qr');
  qr.removeAttribute('src');qr.style.display='none';
  document.getElementById('admin-mfa-secret').textContent='';
  document.getElementById('admin-mfa-setup').style.display='none';
  document.getElementById('admin-mfa-verify').style.display='none';
  document.getElementById('admin-mfa-code').value='';
}
async function renderAdminMfa(){
  const panel=document.getElementById('admin-mfa-panel');
  if(!panel)return;
  resetAdminMfaSetup();
  const status=document.getElementById('admin-mfa-status'),enroll=document.getElementById('admin-mfa-enroll');
  panel.style.display=currentUser&&currentUser.role==='admin'?'':'none';
  if(panel.style.display==='none')return;
  const uid=currentUser.uid;
  enroll.style.display='none';
  status.textContent='Проверка двухфакторной защиты…';
  try{
    const [factors,assurance]=await authDeadline(Promise.all([sb.auth.mfa.listFactors(),sb.auth.mfa.getAuthenticatorAssuranceLevel()]));
    if(!currentUser||currentUser.uid!==uid)return;
    if(factors.error||assurance.error)throw new Error('Не удалось проверить двухфакторную защиту');
    const verified=(factors.data?.totp||[]).find(x=>x.status==='verified');
    if(verified){
      if(assurance.data?.currentLevel==='aal2'){
        status.textContent='Двухфакторная защита включена. Текущий вход подтверждён.';
      }else{
        status.textContent='Для управления сайтом подтвердите вход кодом из приложения.';
        _adminMfaFactor=verified.id;
        document.getElementById('admin-mfa-verify').style.display='';
      }
    }else{
      status.textContent='Двухфакторная защита ещё не настроена. Рекомендуется подключить её для административного аккаунта.';
      enroll.style.display='';
    }
  }catch(e){
    if(!ownProfileSession(uid))return;
    status.textContent='Не удалось проверить настройку защиты. ';
    const retry=document.createElement('button');retry.type='button';retry.className='btn-plain';retry.textContent='Повторить';retry.onclick=()=>renderAdminMfa();
    status.appendChild(retry);
  }
}
async function enrollAdminMfa(){
  if(!currentUser||currentUser.role!=='admin')return;
  const btn=document.getElementById('admin-mfa-enroll'),msg=document.getElementById('admin-mfa-msg');
  const uid=currentUser.uid;
  btn.disabled=true;
  try{
    const {data:existing,error:listError}=await sb.auth.mfa.listFactors();
    if(listError)throw listError;
    if((existing?.totp||[]).some(x=>x.status==='verified')){await renderAdminMfa();return;}
    // Only remove incomplete TOTP enrollment for this same signed-in account.
    for(const f of existing?.all||[]){
      if(f.factor_type==='totp'&&f.status==='unverified'){
        const {error}=await sb.auth.mfa.unenroll({factorId:f.id});if(error)throw error;
      }
    }
    const {data,error}=await sb.auth.mfa.enroll({factorType:'totp',friendlyName:'Китайская тарабарщина'});
    if(error)throw error;
    if(!data?.id||!data?.totp?.secret)throw new Error('Настройка не получена');
    if(!currentUser||currentUser.uid!==uid||!document.getElementById('page-profile').classList.contains('active'))return;
    _adminMfaFactor=data.id;
    const qr=document.getElementById('admin-mfa-qr');
    if(typeof data.totp.qr_code==='string'&&data.totp.qr_code.startsWith('data:image/')){
      qr.src=data.totp.qr_code;qr.style.display='';
    }
    document.getElementById('admin-mfa-secret').textContent='Ключ настройки: '+data.totp.secret;
    document.getElementById('admin-mfa-setup').style.display='';
    document.getElementById('admin-mfa-verify').style.display='';
    btn.style.display='none';msg.textContent='';
  }catch(e){showMsg(msg,'Не удалось подключить защиту: '+(e.message||'ошибка'),'error');}
  finally{btn.disabled=false;}
}
function normalizeMfaCode(value){return String(value||'').replace(/\s/g,'');}
function mfaErrorText(error){
  const c=String(error?.code||'').toLowerCase(),m=String(error?.message||'').toLowerCase();
  if(c.includes('rate_limit')||error?.status===429)return 'Слишком много попыток. Повторите позже.';
  if(c.includes('challenge_expired')||c.includes('otp_expired')||m.includes('expired'))return 'Срок проверки истёк. Введите новый код из приложения.';
  if(c.includes('verification_failed')||c.includes('invalid_totp')||m.includes('invalid code')||m.includes('invalid totp')||m.includes('verification failed'))return 'Код не принят. Выберите запись этого аккаунта, включите автоматические дату и время и введите свежий код.';
  if(c.includes('factor_not_found')||m.includes('factor not found'))return 'Не удалось найти подключённый аутентификатор. Откройте профиль заново.';
  if(c.includes('aal2')||m.includes('aal2'))return 'Сначала подтвердите вход кодом из приложения-аутентификатора.';
  return 'Не удалось подтвердить двухфакторный вход. Проверьте подключение и повторите попытку.';
}
function ownProfileSession(uid){return currentUser?.uid===uid&&_liveAccessToken?.user?.id===uid;}
async function verifyProfileFactor(uid,factorId,code){
  if(!ownProfileSession(uid))throw new Error('session changed');
  const {error}=await sb.auth.mfa.challengeAndVerify({factorId,code});
  if(error)throw error;
  if(!ownProfileSession(uid))throw new Error('session changed');
  const {data,error:levelError}=await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if(levelError)throw levelError;
  if(data?.currentLevel!=='aal2')throw {code:'aal2_required'};
}
async function verifyAdminMfa(){
  if(!currentUser||currentUser.role!=='admin'||!_adminMfaFactor)return;
  const btn=document.getElementById('admin-mfa-confirm'),msg=document.getElementById('admin-mfa-msg');
  const code=normalizeMfaCode(document.getElementById('admin-mfa-code').value),uid=currentUser.uid,factorId=_adminMfaFactor;
  if(!/^\d{6}$/.test(code)){showMsg(msg,'Введите шесть цифр.','error');return;}
  btn.disabled=true;
  try{
    await verifyProfileFactor(uid,factorId,code);
    if(!ownProfileSession(uid))return;
    resetAdminMfaSetup();
    await renderAdminMfa();
    showMsg(msg,'Двухфакторный вход подтверждён. Можно открыть админку.','success');
    renderNav();renderWorksGrid();
  }catch(e){if(ownProfileSession(uid)){document.getElementById('admin-mfa-code').value='';showMsg(msg,mfaErrorText(e),'error');}}
  finally{btn.disabled=false;}
}
let _profilePasswordEpoch=0,_profilePasswordBusy=false,_profileSaveBusy=false;
function resetProfilePasswordForm(){
  _profilePasswordEpoch++;
  const panel=document.getElementById('profile-password-panel'),pass=document.getElementById('profile-password'),code=document.getElementById('profile-password-code'),mfa=document.getElementById('profile-password-mfa'),toggle=document.getElementById('profile-password-toggle'),msg=document.getElementById('profile-password-msg');
  if(panel)panel.hidden=true;
  if(pass){pass.value='';pass.disabled=true;}
  if(code){code.value='';code.disabled=true;}
  if(mfa)mfa.hidden=true;
  if(toggle)toggle.setAttribute('aria-expanded','false');
  if(msg)msg.replaceChildren();
}
function toggleProfilePassword(){
  const panel=document.getElementById('profile-password-panel'),pass=document.getElementById('profile-password');
  if(!panel||!pass||!currentUser||_profilePasswordBusy)return;
  if(!panel.hidden){resetProfilePasswordForm();return;}
  resetProfilePasswordForm();panel.hidden=false;pass.disabled=false;document.getElementById('profile-password-toggle').setAttribute('aria-expanded','true');
  pass.focus({preventScroll:true});
}
async function saveProfile(){
  const nick=document.getElementById('profile-nickname').value.trim(),msg=document.getElementById('profile-msg'),btn=document.getElementById('profile-save');
  if(!nick){showMsg(msg,'Никнейм не может быть пустым.','error');return;}
  if(!currentUser||_profileSaveBusy)return;
  const uid=currentUser.uid;if(!ownProfileSession(uid))return;
  _profileSaveBusy=true;btn.disabled=true;
  try{
    const {data,error}=await sb.from('users').update({nickname:nick}).eq('id',uid).select('nickname').single();
    if(!ownProfileSession(uid))return;
    if(error||!data){showMsg(msg,'Не удалось сохранить профиль. Повторите попытку.','error');return;}
    currentUser.nickname=data.nickname;renderNav();showMsg(msg,'Профиль сохранён!','success');
  }catch(e){if(ownProfileSession(uid))showMsg(msg,'Не удалось сохранить профиль. Проверьте подключение.','error');}
  finally{_profileSaveBusy=false;btn.disabled=false;}
}
async function changeProfilePassword(){
  const panel=document.getElementById('profile-password-panel'),pass=document.getElementById('profile-password'),code=document.getElementById('profile-password-code'),mfa=document.getElementById('profile-password-mfa'),msg=document.getElementById('profile-password-msg'),btn=document.getElementById('profile-password-submit');
  if(!currentUser||_profilePasswordBusy||panel.hidden||pass.disabled)return;
  if(pass.value.length<6){showMsg(msg,'Пароль должен содержать не менее 6 символов.','error');return;}
  const uid=currentUser.uid,epoch=_profilePasswordEpoch,password=pass.value;
  const active=()=>ownProfileSession(uid)&&epoch===_profilePasswordEpoch&&!panel.hidden;
  if(!active())return;
  _profilePasswordBusy=true;btn.disabled=true;pass.disabled=true;code.disabled=true;
  try{
    const {data:level,error:levelError}=await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if(!active())return;
    if(levelError||!level)throw levelError||new Error('assurance unavailable');
    if(level.nextLevel==='aal2'&&level.currentLevel!=='aal2'){
      const {data:factors,error:listError}=await sb.auth.mfa.listFactors();
      if(!active())return;
      if(listError)throw listError;
      const factor=(factors?.totp||[]).find(x=>x.status==='verified');
      if(!factor){showMsg(msg,'Для смены пароля требуется подтверждение 2FA. Обратитесь в поддержку, если приложение недоступно.','error');return;}
      mfa.hidden=false;
      const otp=normalizeMfaCode(code.value);
      if(!/^\d{6}$/.test(otp)){showMsg(msg,'Введите шесть цифр из приложения и снова нажмите «Изменить пароль».','error');return;}
      try{await verifyProfileFactor(uid,factor.id,otp);}catch(e){if(active()){code.value='';showMsg(msg,mfaErrorText(e),'error');}return;}
      if(!active())return;
    }
    const {error}=await sb.auth.updateUser({password});
    if(!active())return;
    if(error){const c=String(error.code||'');if(c.includes('aal2')||/aal2/i.test(error.message||'')){mfa.hidden=false;showMsg(msg,mfaErrorText(error),'error');}else if(c==='same_password')showMsg(msg,'Новый пароль должен отличаться от текущего.','error');else if(c==='weak_password')showMsg(msg,'Выберите более надёжный пароль.','error');else showMsg(msg,'Не удалось изменить пароль. Проверьте требования к паролю и подключение.','error');return;}
    resetProfilePasswordForm();showMsg(document.getElementById('profile-msg'),'Пароль успешно изменён.','success');renderAdminMfa();
  }catch(e){if(active())showMsg(msg,mfaErrorText(e),'error');}
  finally{_profilePasswordBusy=false;btn.disabled=false;if(active()){pass.disabled=false;code.disabled=mfa.hidden;}}
}
let _avatarUploadBusy=false;
async function handleAvatarUpload(e){
  const f=e.target.files[0],uid=currentUser?.uid;if(!f||!uid)return;
  e.target.value='';
  if(_avatarUploadBusy)return;
  if(f.size>20*1024*1024||!/^image\/(jpeg|png|webp|gif|heic|heif)$/i.test(f.type)){_alert('Выберите изображение размером до 20 МБ.');return;}
  _avatarUploadBusy=true;
  const stillOwn=()=>currentUser?.uid===uid&&_liveAccessToken?.user?.id===uid;
  try {
    const compressed=await compressImage(f,256);
    if(!stillOwn())return;
    const path=uid+'/avatar.jpg';
    const {error:upErr}=await sb.storage.from('avatars').upload(path,compressed,{upsert:true,contentType:'image/jpeg'});
    if(upErr)throw upErr;
    if(!stillOwn())return;
    const {data:urlData}=sb.storage.from('avatars').getPublicUrl(path);
    const avatarUrl=urlData.publicUrl+'?t='+Date.now();
    const {data,error}=await sb.from('users').update({avatar:avatarUrl}).eq('id',uid).select('avatar').single();
    if(error||!data?.avatar)throw new Error(error?.message||'Сервер не подтвердил аватар');
    if(!stillOwn())return;
    currentUser.avatar=data.avatar;
    if(_cache['users']?.[uid])_cache['users'][uid].avatar=data.avatar;
    if(document.getElementById('page-profile').classList.contains('active'))renderProfile();
    renderNav();
  }catch(err){if(stillOwn())_alert('Ошибка загрузки аватара: '+err.message);}
  finally{_avatarUploadBusy=false;}
}

function compressImage(file, maxSize){
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Не удалось прочитать изображение')); };
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let w = img.width, h = img.height;
      if(w > h){ if(w > maxSize){ h = Math.round(h*(maxSize/w)); w = maxSize; } }
      else { if(h > maxSize){ w = Math.round(w*(maxSize/h)); h = maxSize; } }
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      canvas.toBlob(blob => { if(blob) resolve(blob); else reject(new Error('canvas.toBlob вернул null')); }, 'image/jpeg', 0.85);
    };
    img.src = url;
  });
}

// ═══ ТЕКСТЫ САЙТА ═════════════════════════════
const DEFAULT_GENRES='Романтика, Исторические, Фэнтези, Уся, Сянься, Повседневность';
const SITE_TEXT_DEFAULTS=Object.freeze({
 home_quote:'«Переводчики тоже люди»',
 home_desc:'Здесь я публикую любительские переводы китайских новелл.\nЕСЛИ НИЖЕ ВО ВКЛАДКЕ ПЕРЕВОДЫ НЕТ РАБОТ, ТО ИСПОЛЬЗУЙТЕ ВПН.',
 about_p1:'Привет! Я Дракон — автор проекта «Китайская тарабарщина».',
 about_p2:'Перевожу новеллы любимых авторов. Все переводы находятся в свободном или закрытом доступе, а также разрешено распространение бесплатных работ.',
 about_genres:DEFAULT_GENRES
});
function siteText(k){const v=_cache[k];return typeof v==='string'&&v.trim()&&!v.includes('переводчик плохо поработал')?v:SITE_TEXT_DEFAULTS[k]||'';}
function applyTexts(){
  const s=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};
  s('home-quote',siteText('home_quote'));
  s('home-desc',siteText('home_desc'));
  s('about-p1',siteText('about_p1'));
  s('about-p2',siteText('about_p2'));
  const gEl=document.getElementById('about-genres');
  if(gEl){
    const list=String(getData('about_genres',DEFAULT_GENRES)||'').split(/[,;·\n]+/).map(x=>x.trim()).filter(Boolean).slice(0,30);
    gEl.innerHTML=(list.length?list:DEFAULT_GENRES.split(', ')).map(g=>'<span class="tag">'+esc(g)+'</span>').join('');
  }
}

// ═══ AUTH MODAL ═══════════════════════════════
function openAuthModal(tab){ switchAuthTo(tab); document.getElementById('auth-modal').classList.add('active'); }
function closeAuthModal(){
  document.getElementById('auth-modal').classList.remove('active');
  // Сбрасываем кнопки на случай если модал закрыли вручную во время загрузки
  const loginBtn=document.querySelector('#login-form .btn-plain.filled');
  if(loginBtn){loginBtn.disabled=false;loginBtn.textContent='Войти';}
  const regBtn=document.querySelector('#register-form .btn-plain.filled');
  if(regBtn){regBtn.disabled=false;regBtn.textContent='Создать аккаунт';}
}
function switchAuthTo(tab){
  document.getElementById('login-form').style.display=tab==='login'?'':'none';
  document.getElementById('register-form').style.display=tab==='register'?'':'none';
}

// ═══ ТЕМА ═════════════════════════════════════
const THEMES = [
  { id: 'light',  label: 'Светлая',     dot: '#f5ead6', icon: '☀' },
  { id: 'sepia',  label: 'Сепия',       dot: '#d4a870', icon: '📜' },
  { id: 'gray',   label: 'Серая',       dot: '#e0e0e0', icon: '🌫' },
  { id: 'dark',   label: 'Тёмная',      dot: '#1a1410', icon: '🌙' },
  { id: 'night',  label: 'Ночная синяя',dot: '#0f1520', icon: '✦' },
];
let _currentTheme = 'light';
function applyTheme(id) {
  if(typeof window.applySiteThemeEarly==='function')id=window.applySiteThemeEarly(id);
  else {
    if(!THEMES.some(t=>t.id===id))id='light';
    THEMES.forEach(t => document.body.classList.remove(t.id));
    if(id!=='light')document.body.classList.add(id);
  }
  _currentTheme = id;
  try{localStorage.setItem('theme', id);}catch(_){}
}
function toggleTheme(ddId) {
  ddId = ddId || 'theme-dropdown';
  const el = document.getElementById(ddId);
  if (el) el.classList.toggle('open');
}
function setTheme(id) {
  applyTheme(id);
  document.querySelectorAll('.theme-dropdown').forEach(el => el.classList.remove('open'));
  renderNav();
}
document.addEventListener('click', e => {
  if (e.target.closest('.theme-toggle') || e.target.closest('.theme-dropdown')) return;
  document.querySelectorAll('.theme-dropdown').forEach(el => el.classList.remove('open'));
});

// ═══ БУРГЕР ═══════════════════════════════════
function toggleBurger(){
  cancelSectionJump();
  const b=document.getElementById('burger-btn'),l=document.getElementById('nav-main-links'),open=!l.classList.contains('open');
  b.classList.toggle('open',open);l.classList.toggle('open',open);b.setAttribute('aria-expanded',String(open));
  document.querySelectorAll('.theme-dropdown').forEach(el=>el.classList.remove('open'));
}
function closeBurger(){
  const b=document.getElementById('burger-btn'),l=document.getElementById('nav-main-links');
  if(b){b.classList.remove('open');b.setAttribute('aria-expanded','false');}if(l)l.classList.remove('open');
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('nav'))closeBurger();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeBurger();});

// ═══ BOOK MODAL ═══════════════════════════════
function shopBookLinks(b){if(!b?.access_enabled||!(Number(b.price)>0))return '';const id=Number(b.id);if(!Number.isSafeInteger(id)||id<=0)return '';return '<div class="shop-book-links">'+(!hasPermanentBookAccess(id)?'<a class="btn-plain" href="shop.html?book='+id+'">Комплект −10%</a>':'')+'<a class="btn-plain" href="pay.html?book='+id+'&amp;mode=gift">Подарить</a></div>';}
function openBookModal(id){
  const b=getData('books',[]).find(x=>String(x.id)===String(id)); if(!b)return;
  recordCatalogStage(id,'card');
  const saved=isSavedBook(id);
  const isAdmin=currentUser&&currentUser.role==='admin';
  const prog=bookProgress(id);
  const progHtml=prog.total&&currentUser?
    '<div style="margin:12px 0 16px">'+
      '<div class="prog-bar"><div class="prog-fill" style="width:'+prog.pct+'%"></div></div>'+
      '<div class="prog-label">'+prog.done+' / '+prog.total+' глав ('+prog.pct+'%)</div>'+
    '</div>':'';
  const tags = typeof b.tags === 'string' ? b.tags.split(',').map(t=>t.trim()).filter(Boolean) : (Array.isArray(b.tags)?b.tags:[]);
  const coverHtml=safeImg(b.cover)?'<img src="'+safeImg(b.cover)+'" style="max-width:100%;max-height:200px;object-fit:cover;margin-bottom:14px;border:1px solid var(--divider)">':'';
  document.getElementById('book-modal-content').innerHTML=
    coverHtml+
    '<div class="modal-badge">'+esc(b.badge)+'</div>'+
    '<div class="modal-title">'+esc(b.title)+'</div>'+
    '<div class="modal-author">'+esc(b.author)+'</div>'+
    '<div class="modal-meta">'+esc(b.meta||'')+'</div>'+
    '<div class="modal-tags">'+tags.map(t=>'<span class="modal-tag">'+esc(t)+'</span>').join('')+'</div>'+
    translatorCredit(b)+
    '<div class="modal-desc">'+esc(b.desc||'')+'</div>'+
    progHtml+
    '<div class="modal-actions">'+
      continueBtn(b.id,'btn-plain filled')+
      (!getLastChapId(b.id)&&!isAdmin&&!isBookUnlocked(b.id)&&freePreviewCount(b.id)>0&&getChapters(b.id).length?'<button class="btn-plain filled" onclick="closeBookModal();_navStack.length=0;_navStack.push({type:\'main\'});openChapter('+b.id+',0)">Читать бесплатно</button>':'')+
      (currentUser?subBtn(b.id):'')+
      '<button class="btn-plain'+(getLastChapId(b.id)||(!isAdmin&&!isBookUnlocked(b.id)&&freePreviewCount(b.id)>0&&getChapters(b.id).length)?'':' filled')+'" onclick="closeBookModal();_navStack.length=0;openBookDetail('+b.id+')">Все главы</button>'+
      '<button class="btn-plain" onclick="toggleSave('+b.id+');closeBookModal()">'+(saved?'✕ Убрать':'+ Сохранить')+'</button>'+
      (isAdmin?'<button class="btn-plain" onclick="adminEditBookForm('+b.id+');closeBookModal()">✎ Ред.</button>':'')+
    '</div>'+shopBookLinks(b);
  document.getElementById('book-modal').classList.add('active');
}
function closeBookModal(){ document.getElementById('book-modal').classList.remove('active'); }

// ═══ КОДОВЫЙ ЗАМОК ДЛЯ ГЛАВ ═══════════════════
let _pendingAccessAction=null;
// ═══ ЗАЩИТА ТЕКСТА: невидимая метка покупателя ═══
const _WM=['\u200B','\u200C','\u200D','\u2060'];
function wmEncode(hex){
  let o='\uFEFF';
  for(const ch of hex){ const v=parseInt(ch,16); if(isNaN(v))continue; o+=_WM[v>>2]+_WM[v&3]; }
  return o+'\uFEFF';
}
function wmDecode(text){
  const res=[]; const re=/\uFEFF([\u200B\u200C\u200D\u2060]+)\uFEFF/g; let m;
  while((m=re.exec(text))){ const s=m[1]; if(s.length%2)continue; let h=''; for(let i=0;i+1<s.length;i+=2){ h+=((_WM.indexOf(s[i])<<2)|_WM.indexOf(s[i+1])).toString(16);} res.push(h); }
  return [...new Set(res)];
}
async function leakPaste(){
  try{ const t=await navigator.clipboard.readText(); document.getElementById('leak-text').value=t; adminFindLeaker(); }
  catch(_){ _alert('Браузер не дал доступ к буферу. Кликните в поле и нажмите Ctrl+V.'); }
}
async function adminFindLeaker(){
  const out=document.getElementById('leak-result');
  const ids=wmDecode(document.getElementById('leak-text').value||'');
  if(!ids.length){ out.innerHTML='<p style="color:var(--red)">Метка не найдена. Возможно, текст перепечатали вручную или сделали скриншот — тогда ищите email на картинке.</p>'; return; }
  let html='';
  const hasGuestMark=ids.some(h=>/^f[0-9a-f]{32}$/.test(h));
  for(const h of ids){
    if(/^f[0-9a-f]{32}$/.test(h)){
      const mark=h.slice(1).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
      const {data,error}=await sb.rpc('admin_guest_mark_details',{p_mark:mark});
      html+='<p><b>Гостевая выдача</b> · '+esc(mark)+'<br>'+(error?'Не удалось проверить метку.':data?esc(data.title||String(data.book_id))+' · глава '+esc(String(data.chapter_id))+'<br>'+esc(new Date(data.issued_at).toLocaleString('ru-RU')):'Запись не найдена или старше 90 дней.')+'<br>Метка указывает на выдачу текста, а не на личность читателя.</p>';
      continue;
    }
    if(h==='e'||h==='guest'){if(!hasGuestMark)html+='<p>Гость без аккаунта (старая общая метка)</p>';continue;}
    if(!/^[0-9a-f]{32}$/.test(h)){html+='<p>Неизвестный формат метки.</p>';continue;}
    const uid=h.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
    const {data}=await sb.from('users').select('email,nickname').eq('id',uid).maybeSingle();
    html+='<p><b>'+esc(data?data.email:uid)+'</b>'+(data&&data.nickname?' ('+esc(data.nickname)+')':'')+'</p>';
  }
  out.innerHTML='<p>Найденные метки:</p>'+html;
}
// Paid text is isolated from ordinary page CSS/DOM. This is friction, not DRM.
const protectedParagraphs=new WeakMap();
function paragraphTextRoot(p){return protectedParagraphs.get(p)||p;}
function renderChapterBody(content,imgHtml,chapterHtml,protect){
  if(!protect||!Element.prototype.attachShadow){content.innerHTML=imgHtml+chapterHtml;return;}
  const template=document.createElement('template');template.innerHTML=imgHtml+chapterHtml;
  for(const p of template.content.querySelectorAll('p[data-p]')){
    const host=document.createElement('span'),root=host.attachShadow({mode:'closed'});
    const style=document.createElement('style');
    style.textContent=':host{display:inline!important} .protected-ink,.protected-ink *{-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important} mark[data-note-color]{color:inherit;border-radius:2px;box-decoration-break:clone;-webkit-box-decoration-break:clone} mark[data-note-color=gold]{background:#e8c65c85} mark[data-note-color=rose]{background:#f58aa58a} mark[data-note-color=mint]{background:#80c8a58f} mark[data-note-color=blue]{background:#79b8e88a} @media print{.protected-ink{display:none!important}}';
    const ink=document.createElement('span');ink.className='protected-ink';
    // WebKit can expose only the prefixed selection property; inline guards also survive stylesheet overrides.
    ink.style.setProperty('-webkit-user-select','none','important');ink.style.setProperty('user-select','none','important');ink.style.setProperty('-webkit-touch-callout','none','important');
    ink.append(...p.childNodes);
    for(const event of ['copy','cut','dragstart','contextmenu','selectstart'])root.addEventListener(event,e=>e.preventDefault(),true);
    root.append(style,ink);protectedParagraphs.set(p,ink);p.append(host);
  }
  content.replaceChildren(template.content);
}
// запрет копирования в платных главах
['copy','cut','dragstart','contextmenu','selectstart'].forEach(ev=>document.addEventListener(ev,e=>{
  const selector=['contextmenu','selectstart'].includes(ev)?'#chapter-content.protected':'#chapter-content.protected, #chapter-content.copy-guarded';
  const c=document.querySelector(selector),s=window.getSelection();if(c&&(e.target?.closest?.(selector)||(s?.anchorNode&&c.contains(s.anchorNode)))) e.preventDefault();
},true));
document.addEventListener('keydown',e=>{
  const _pc=document.querySelector('#chapter-content.protected, #chapter-content.copy-guarded');
  if(!_pc||!_pc.offsetParent) return;
  const _t=e.target; if(_t&&(_t.tagName==='INPUT'||_t.tagName==='TEXTAREA'||_t.isContentEditable)) return;
  const k=(e.key||'').toLowerCase();
  if((e.ctrlKey||e.metaKey)&&(['c','x','s','p','u'].includes(k)||(k==='a'&&_pc.classList.contains('protected')))) e.preventDefault();
},true);
// Old unscoped code caches could be inherited by a different account. Do not migrate them.
try{localStorage.removeItem('_bookCodes');localStorage.removeItem('_unlockedBooks');}catch(_){}
function accessStorageKey(base){return base+':'+(currentUser?.uid||'guest');}
function getBookCode(bookId){ try{ return (JSON.parse(localStorage.getItem(accessStorageKey('_bookCodes'))||'{}'))[String(bookId)]||null; }catch(_){ return null; } }
function setBookCode(bookId,code){ try{ const m=JSON.parse(localStorage.getItem(accessStorageKey('_bookCodes'))||'{}'); m[String(bookId)]=code; localStorage.setItem(accessStorageKey('_bookCodes'),JSON.stringify(m)); }catch(_){} }
function getUnlockedBooks(){
  try{return JSON.parse(localStorage.getItem(accessStorageKey('_unlockedBooks'))||'{}');}catch(_){return {};}
}
function forgetBookCode(bookId){
  const key=String(bookId);
  for(const base of ['_bookCodes','_unlockedBooks']){
    try{const store=accessStorageKey(base),m=JSON.parse(localStorage.getItem(store)||'{}');delete m[key];localStorage.setItem(store,JSON.stringify(m));}catch(_){}
  }
  if(_cache['access_uid']===currentUser?.uid)_cache['subscription_access']=(_cache['subscription_access']||[]).filter(id=>String(id)!==key);
}
function hasPermanentBookAccess(bookId){
  return !!currentUser&&_cache['access_uid']===currentUser.uid&&(_cache['access']||[]).some(x=>String(x)===String(bookId));
}
function freePreviewCount(bookId){
  const b=getData('books',[]).find(x=>String(x.id)===String(bookId));
  const n=Number(b&&b.free_chapters);
  return b&&b.access_enabled&&Number.isSafeInteger(n)&&n>0?Math.min(n,100000):0;
}
function isFreePreviewChapter(bookId,chapIdx){
  const n=freePreviewCount(bookId);
  const chapters=getChapters(bookId),ch=chapters[chapIdx];
  if(!n||!ch||isScheduled(ch))return false;
  const published=chapters.filter(c=>!isScheduled(c));
  const rank=published.findIndex(c=>String(c.id)===String(ch.id));
  return rank>=0&&rank<n;
}
function firstLockedChapter(bookId){
  if((currentUser&&currentUser.role==='admin')||isBookUnlocked(bookId))return -1;
  return getChapters(bookId).findIndex((ch,i)=>!isScheduled(ch)&&!isFreePreviewChapter(bookId,i));
}
function previewPurchaseButton(bookId,idx,label){
  return '<button class="btn-plain filled" onclick="openChapter('+Number(bookId)+','+idx+')">'+esc(label)+'</button>';
}
function isBookUnlocked(bookId){
  const b=getData('books',[]).find(x=>String(x.id)===String(bookId));
  if(!b||!b.access_enabled) return true;
  if(hasPermanentBookAccess(bookId))return true;
  if(currentUser&&_cache['access_uid']===currentUser.uid&&(_cache['subscription_access']||[]).some(x=>String(x)===String(bookId)))return true;
  return !!getBookCode(bookId)&&getUnlockedBooks()[String(bookId)]===true;
}
// ═══ ОПЛАТА (Platega) ═══
async function loadAccess(){
  if(!currentUser){_cache['access']=[];_cache['subscription_access']=[];_cache['access_uid']=null;return false;}
  const uid=currentUser.uid;
  if(_cache['access_uid']!==uid){_cache['access']=[];_cache['subscription_access']=[];_cache['access_uid']=uid;}
  const [paid,subscription]=await Promise.all([
    sb.from('book_access').select('book_id').eq('user_id',uid),
    Promise.resolve(sb.rpc('subscription_book_ids')).catch(()=>({error:true}))
  ]);
  if(!currentUser||currentUser.uid!==uid)return false;
  if(!subscription.error&&Array.isArray(subscription.data))_cache['subscription_access']=subscription.data;
  if(paid.error||!Array.isArray(paid.data))return false;
  _cache['access']=paid.data.map(r=>r.book_id);
  // Renew private offline access only for a currently verified, non-banned account.
  const offline=window.OfflineLibrary;
  if(offline?.identity()?.uid===uid){
    try{
      const p=await sb.rpc('offline_entitlements');
      if(currentUser?.uid===uid&&offline.identity()?.uid===uid){
        if(!p.error&&p.data?.banned){offline.invalidate(null);return false;}
        if(!p.error&&p.data&&p.data.banned===false&&Array.isArray(p.data.books)&&!(currentUser.role==='admin'&&!p.data.admin))await offline.reconcile(uid,p.data.books);
      }
    }catch(e){console.warn('offline access refresh:',e);}
  }
  return !!currentUser&&currentUser.uid===uid;
}
async function buyBook(method){
  const pa=_pendingAccessAction; if(!pa) return;
  const msg=document.getElementById('access-msg');
  if(!currentUser){ closeAccessModal(); openAuthModal('login'); return; }
  const uid=currentUser.uid;
  if(_liveAccessToken?.user?.id!==uid)return;
  msg.innerHTML='<p style="color:var(--muted)">Создаём платёж…</p>';
  const {data,error}=await sb.functions.invoke('platega-create',{body:{book_id:Number(pa.bookId),method,return_url:location.origin+location.pathname}});
  if(currentUser?.uid!==uid||_liveAccessToken?.user?.id!==uid||_pendingAccessAction!==pa)return;
  if(error||!data||data.error){ msg.innerHTML='<p style="color:var(--red)">'+((data&&data.error)?esc(data.error):'Онлайн-оплата скоро будет доступна. Пока можно получить доступ по коду — напишите на chinesetarabarshchina@gmail.com')+'</p>'; return; }
  if(data.already){ await loadAccess(); closeAccessModal(); openBookDetail(pa.bookId); return; }
  try{ sessionStorage.setItem('_payBook',String(pa.bookId)); }catch(_){}
  try{const u=new URL(data.redirect);if(u.protocol!=='https:'||u.username||u.password)throw new Error('unsafe redirect');location.assign(u.href);}catch(_){showMsg(msg,'Некорректная ссылка оплаты.','error');}
}
async function reconcileMyPayment(bookId){
  if(!currentUser||!Number.isSafeInteger(bookId)||bookId<=0)return null;
  try{
    const {data,error}=await sb.functions.invoke('platega-webhook',{body:{action:'reconcile',book_id:bookId}});
    return error?null:data;
  }catch(_){return null;}
}
async function checkPaymentReturn(){
  const q=new URLSearchParams(location.search);
  const id=q.get('paid'), fail=q.get('payfail');
  if(!id&&!fail) return;
  try{history.replaceState({},'',location.pathname);}catch(_){}
  if(fail){ _alert('Оплата не прошла. Попробуйте ещё раз.'); return; }
  const bookId=Number(id);if(!Number.isSafeInteger(bookId)||bookId<=0)return;
  // Verify a pending payment on the server even if the callback never arrived.
  let checkedUid=null;
  for(let i=0;i<20;i++){
    if(!currentUser){ await new Promise(r=>setTimeout(r,1000)); continue; }
    const uid=currentUser.uid;
    if(checkedUid!==uid){checkedUid=uid;await reconcileMyPayment(bookId);}
    if(currentUser?.uid!==uid)return;
    const refreshed=await loadAccess();
    if(currentUser?.uid!==uid)return;
    if(refreshed&&(_cache['access']||[]).some(x=>String(x)===String(id))){ _alert('Доступ к произведению открыт!'); renderWorksGrid(); _navStack.length=0; openBookDetail(Number(id)); return; }
    await new Promise(r=>setTimeout(r,3000));
  }
  _alert('Подтверждение платежа пока не получено. Если деньги списаны, не платите повторно: обратитесь к администрации.');
}
function requireBookAccess(bookId, action){
  recordCatalogStage(bookId,'checkout');
  _pendingAccessAction={bookId,action};
  const msgEl=document.getElementById('access-msg'); if(msgEl)msgEl.innerHTML='';
  const inp=document.getElementById('access-code-input'); if(inp)inp.value='';
  const b=getData('books',[]).find(x=>String(x.id)===String(bookId));
  const buy=document.getElementById('access-buy');
  if(buy){
    buy.innerHTML=(b&&b.price)?'<a class="buy-banner" href="pay.html?book='+encodeURIComponent(b.id)+'">'+
      '<span class="bb-l"><span class="bb-tag">Полный доступ навсегда</span><span class="bb-t">Открыть все главы</span><span class="bb-s">Разовая оплата по СБП · доступ сразу</span></span>'+
      '<span class="bb-r"><span class="bb-p">'+esc(Number(b.price).toLocaleString('ru-RU'))+' ₽</span><span class="bb-b"><span>Купить</span><span aria-hidden="true">→</span></span></span></a>'+
      '<div class="bb-or"><span>или введите код</span></div>':'';
  }
  const modal=document.getElementById('access-modal');
  modal.classList.add('active');
  const box=modal.querySelector('.modal-box');
  if(box){box.scrollTop=0;box.focus({preventScroll:true});}
}
function closeAccessModal(){
  document.getElementById('access-modal').classList.remove('active');
  _pendingAccessAction=null;
}
let _accessCodeBusy=false;
async function submitAccessCode(){
  if(!_pendingAccessAction||_accessCodeBusy)return;
  const pending=_pendingAccessAction,uid=currentUser?.uid||null;
  const {bookId,action}=pending;
  const entered=(document.getElementById('access-code-input').value||'').trim();
  if(!entered||entered.length>256){showMsg(document.getElementById('access-msg'),'Введите корректный код.','error');return;}
  _accessCodeBusy=true;
  let result;
  try{result=await sb.rpc(uid?'redeem_book_code':'check_book_code',{p_book_id:Number(bookId),p_code:entered});}catch(e){result={error:{message:e?.message||'Ошибка подключения'}};}finally{_accessCodeBusy=false;}
  if(_pendingAccessAction!==pending||(currentUser?.uid||null)!==uid)return;
  const {data:ok,error}=result;
  if(error){ document.getElementById('access-msg').innerHTML='<p style="color:var(--red)">Ошибка проверки: '+esc(error.message)+'</p>'; return; }
  if(ok===true){
    if(uid){
      forgetBookCode(bookId);
      if(_cache['access_uid']===uid)_cache['subscription_access']=[...new Set([...(_cache['subscription_access']||[]),Number(bookId)])];
      else { _cache['access']=[];_cache['subscription_access']=[Number(bookId)];_cache['access_uid']=uid; }
    }else{
      setBookCode(bookId,entered);
      const unlocked=getUnlockedBooks();
      unlocked[String(bookId)]=true;
      try{localStorage.setItem(accessStorageKey('_unlockedBooks'),JSON.stringify(unlocked));}catch(_){}
    }
    _pendingAccessAction=null;
    document.getElementById('access-modal').classList.remove('active');
    if(action)action();
  } else {
    document.getElementById('access-msg').innerHTML='<p style="color:var(--red)">Неверный код. Попробуйте снова.</p>';
  }
}

// ═══ BOOK DETAIL ══════════════════════════════
function openBookDetail(bookId){
  const b0=getData('books',[]).find(x=>String(x.id)===String(bookId)); if(!b0)return;
  recordCatalogStage(bookId,'card');
  const isAdmin0=currentUser&&currentUser.role==='admin';
  if(!isAdmin0 && !isBookUnlocked(bookId) && !freePreviewCount(bookId)){
    requireBookAccess(bookId, ()=>_openBookDetailInner(bookId));
    return;
  }
  _openBookDetailInner(bookId);
}
function _openBookDetailInner(bookId){
  currentBookId=bookId;
  const b=getData('books',[]).find(x=>String(x.id)===String(bookId)); if(!b)return;
  _chList={bookId:bookId,q:'',page:-1};
  renderBookHeader(b);
  renderChaptersList(bookId);
  _navStack.push({type:document.getElementById('page-saved')?.classList.contains('active')?'saved':'main'});
  try{history.pushState({page:'book',bookId},'',bookUrl(bookId));}catch(_){}
  showPageRaw('book');
}

function renderBookHeader(b){
  const isAdmin=currentUser&&currentUser.role==='admin';
  document.getElementById('book-detail-header').innerHTML=
    '<button class="btn-plain" onclick="goBack()" style="margin-bottom:16px">← Назад</button>'+
    '<div class="section-tag">Произведение</div><h2>'+esc(b.title)+'</h2>'+
    '<p style="color:var(--muted);font-style:italic">'+esc(b.author)+'</p>'+translatorCredit(b,true)+
    (b.access_enabled?'<p style="color:var(--gold);font-size:0.82rem;margin-top:4px">'+(isAdmin||isBookUnlocked(b.id)?(isAdmin||hasPermanentBookAccess(b.id)?'Полный доступ открыт':'Доступ по коду · до смены кода'):(freePreviewCount(b.id)?'Первые '+Math.min(freePreviewCount(b.id),getChapters(b.id).filter(c=>!isScheduled(c)).length)+' гл. бесплатно · далее полный доступ':'🔒 Главы закрыты кодом доступа'))+'</p>':'')+
    shopBookLinks(b)+
    (!isAdmin&&!isBookUnlocked(b.id)&&freePreviewCount(b.id)>0&&firstLockedChapter(b.id)>=0?'<div style="margin-top:12px">'+previewPurchaseButton(b.id,firstLockedChapter(b.id),b.price?'Открыть все главы · '+Number(b.price).toLocaleString('ru-RU')+' ₽':'Открыть все главы')+'</div>':'')+
    '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">'+continueBtn(b.id,'btn-plain filled')+(currentUser?subBtn(b.id):'')+
    (isAdmin?'<button class="btn-plain" onclick="initAdminPage(\'chapters\')">+ Добавить главу</button>':'')+'</div>'+
    '<div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button type="button" class="btn-plain" id="offline-save-btn" onclick="saveOfflineBook('+Number(b.id)+')">↓ Сохранить офлайн</button><a class="btn-plain" href="offline.html">Офлайн-библиотека</a></div><p id="offline-save-status" role="status" aria-live="polite" style="font-size:.9rem;color:var(--muted)"></p>'+
    '<input type="text" id="chapters-search" placeholder="Поиск главы по названию или номеру…" value="'+esc(_chList.q||'')+'" oninput="chSearch(this.value)" style="width:100%;margin-top:22px;background:var(--form-bg);border:1px solid var(--divider);padding:10px 14px;font-family:\'EB Garamond\',serif;font-size:1rem;color:var(--ink);outline:none">';
}
// ═══ ПРИЛОЖЕНИЕ (PWA) ═══
let _installEvt=null;
const _isStandalone=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function showInstallLinks(on){ document.querySelectorAll('.install-link').forEach(a=>a.style.display=on?'':'none'); }
if('serviceWorker' in navigator && location.protocol==='https:'){
  const register=()=>navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).catch(e=>console.warn('sw:',e));
  if(document.readyState==='complete')register();else window.addEventListener('load',register,{once:true});
}
window.addEventListener('beforeinstallprompt',e=>{ e.preventDefault(); _installEvt=e; showInstallLinks(true); });
window.addEventListener('appinstalled',()=>{ _installEvt=null; showInstallLinks(false); });
onSiteDomReady(()=>{
  // на iPhone и в браузерах без автоустановки показываем ссылку с инструкцией
  if(!_isStandalone()) showInstallLinks(true);
});
const INSTALL_GUIDES={
  chrome:{name:'Chrome',html:'<p><b>Android, Google Chrome</b></p><ol style="padding-left:20px"><li>Откройте сайт в Chrome.</li><li>Нажмите <b>⋮</b> в правом верхнем углу.</li><li>Выберите <b>«Установить приложение»</b> (или «Добавить на главный экран» → <b>«Установить»</b>).</li><li>На рабочем столе появится иконка с драконом.</li></ol>'},
  safari:{name:'iPhone',html:'<p><b>iPhone / iPad, Safari</b></p><ol style="padding-left:20px"><li>Откройте сайт именно в <b>Safari</b>.</li><li>Нажмите <b>«Поделиться»</b> — квадрат со стрелкой вверх внизу экрана.</li><li>Пролистайте и выберите <b>«На экран „Домой“»</b>.</li><li>Нажмите <b>«Добавить»</b>.</li></ol>'},
  yandex:{name:'Яндекс',html:'<p><b>Яндекс Браузер (с Алисой)</b></p><ol style="padding-left:20px"><li>Откройте сайт в Яндекс Браузере.</li><li>Нажмите <b>⋮</b> (три точки) в строке адреса или внизу.</li><li>Выберите <b>«Добавить ярлык»</b> / <b>«Установить приложение»</b>.</li><li>Подтвердите — иконка появится на рабочем столе.</li></ol>'},
  tg:{name:'Telegram',html:'<p><b>Если вы читаете из Telegram</b></p><p>Внутри Telegram установить нельзя. Нажмите <b>⋮</b> вверху → <b>«Открыть в браузере»</b> и установите оттуда по инструкции для своего браузера.</p>'}
};
function installTab(k){
  document.querySelectorAll('.inst-tab').forEach(b=>b.classList.toggle('on',b.dataset.k===k));
  document.getElementById('install-guide').innerHTML=INSTALL_GUIDES[k].html;
}
async function installApp(){
  const ua=navigator.userAgent;
  const tg=/Telegram/i.test(ua)||!!(window.Telegram&&window.Telegram.WebApp&&window.Telegram.WebApp.initData);
  const def= tg?'tg' : /iphone|ipad|ipod/i.test(ua)?'safari' : /YaBrowser|YaSearch|Yandex/i.test(ua)?'yandex' : 'chrome';
  const oneClick=_installEvt?'<button class="btn-plain filled" style="width:100%;margin-bottom:18px" onclick="doInstallPrompt()">📲 Установить в один клик</button>':'';
  document.getElementById('install-body').innerHTML=
    '<p style="color:var(--muted);font-size:0.92rem;margin-bottom:14px">Сайт можно поставить на телефон как приложение: иконка на рабочем столе, открывается сразу, без адресной строки. Это <b>не расширение и не APK</b> — никаких разрешений, удаляется как обычная иконка.</p>'+
    oneClick+
    '<p><a href="reader-guide-dragon.pdf" target="_blank" rel="noopener">Инструкция по приложению и библиотеке (PDF)</a></p>'+
    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">'+
      Object.keys(INSTALL_GUIDES).map(k=>'<button class="rtb-btn inst-tab" data-k="'+k+'" onclick="installTab(\''+k+'\')">'+INSTALL_GUIDES[k].name+'</button>').join('')+
    '</div><div id="install-guide"></div>';
  installTab(def);
  document.getElementById('install-modal').classList.add('active');
}
async function doInstallPrompt(){
  if(!_installEvt) return;
  _installEvt.prompt();
  const {outcome}=await _installEvt.userChoice;
  if(outcome==='accepted'){ _installEvt=null; showInstallLinks(false); document.getElementById('install-modal').classList.remove('active'); }
}

// ═══ ОПЕЧАТКИ ═══
let _typoText='';
document.addEventListener('selectionchange',()=>{
  const btn=document.getElementById('typo-btn'); if(!btn) return;
  const pg=document.getElementById('page-chapter');
  const sel=window.getSelection&&window.getSelection();
  const content=document.getElementById('chapter-content');
  const txt=sel?String(sel).trim():'';
  if(pg&&pg.classList.contains('active')&&txt.length>1&&txt.length<1000&&sel.anchorNode&&content&&content.contains(sel.anchorNode)){
    _typoText=txt; btn.style.display='block';
  } else if(!txt){ btn.style.display='none'; }
});
function openTypoModal(){
  if(!_typoText) return;
  document.getElementById('typo-btn').style.display='none';
  document.getElementById('typo-fragment').textContent=_typoText;
  document.getElementById('typo-comment').value='';
  document.getElementById('typo-msg').innerHTML='';
  document.getElementById('typo-modal').classList.add('active');
}
function closeTypoModal(){ document.getElementById('typo-modal').classList.remove('active'); }
async function submitTypo(){
  const msg=document.getElementById('typo-msg');
  if(!currentUser){showMsg(msg,'Войдите в аккаунт, чтобы сообщить об опечатке.','error');return;}
  const ch=getChapters(currentBookId)[currentChapIdx];
  if(!ch||!_typoText){ closeTypoModal(); return; }
  const btn=document.querySelector('#typo-modal .btn-plain.filled'); if(btn) btn.disabled=true;
  const {error}=await sb.from('typo_reports').insert({
    book_id:Number(currentBookId), chapter_id:String(ch.id), chapter_title:ch.title,
    fragment:_typoText.slice(0,1000), comment:(document.getElementById('typo-comment').value||'').trim().slice(0,1000)||null,
    user_uid:currentUser?currentUser.uid:null, nickname:currentUser?(currentUser.nickname||currentUser.email):'Гость'
  });
  if(btn) btn.disabled=false;
  if(error){ showMsg(msg,'Ошибка: '+error.message,'error'); return; }
  showMsg(msg,'Спасибо! Сообщение отправлено.','success');
  _typoText=''; try{window.getSelection().removeAllRanges();}catch(_){}
  setTimeout(closeTypoModal,1200);
}
async function renderAdminTypos(){
  const list=document.getElementById('admin-typos-list'); if(!list) return;
  const showRes=document.getElementById('typos-show-resolved').checked;
  let q=sb.from('typo_reports').select('*').order('created_at',{ascending:false}).limit(200);
  if(!showRes) q=q.eq('resolved',false);
  const {data,error}=await q;
  if(error){ list.innerHTML='<p style="color:var(--red)">Ошибка: '+esc(error.message)+'</p>'; return; }
  const books=getData('books',[]);
  const open=(data||[]).filter(t=>!t.resolved).length;
  const tabEl=document.querySelectorAll('.admin-tab')[6];
  if(tabEl) tabEl.innerHTML='Опечатки'+(open?' <span class="admin-notif-dot"></span>':'');
  if(!data||!data.length){ list.innerHTML='<p style="color:var(--muted)">Сообщений нет 🎉</p>'; return; }
  list.innerHTML=data.map(t=>{
    const b=books.find(x=>String(x.id)===String(t.book_id))||{};
    return '<div class="comment-admin" style="'+(t.resolved?'opacity:0.55':'')+'"><div style="flex:1;min-width:0">'+
      '<div class="notif-source">📖 '+esc(b.title||('Книга '+t.book_id))+' · '+esc(t.chapter_title||'')+'</div>'+
      '<div style="font-style:italic;margin:6px 0;border-left:2px solid var(--red);padding-left:8px">'+esc(t.fragment)+'</div>'+
      (t.comment?'<div style="font-size:0.92rem">💬 '+esc(t.comment)+'</div>':'')+
      '<div style="font-size:0.75rem;color:var(--muted);margin-top:4px">'+esc(t.nickname||'')+' · '+esc(fmtDateTime(t.created_at))+'</div>'+
      '</div><div style="display:flex;flex-direction:column;gap:6px">'+
      '<button class="btn-sm" onclick="openTypoChapter('+Number(t.book_id)+',\''+jsq(t.chapter_id)+'\')">Открыть</button>'+
      '<button class="btn-sm" onclick="resolveTypo(\''+jsq(t.id)+'\','+!t.resolved+')">'+(t.resolved?'Вернуть':'✓ Исправлено')+'</button>'+
      '<button class="btn-sm danger" onclick="deleteTypo(\''+jsq(t.id)+'\')">✕</button></div></div>';
  }).join('');
}
function openTypoChapter(bookId,chId){ openChapterById(bookId,chId); }
async function resolveTypo(id,val){const {data,error}=await sb.from('typo_reports').update({resolved:val}).eq('id',id).select('id');if(error||!data?.length){_alert('Не удалось изменить статус.');return;}renderAdminTypos();}
async function deleteTypo(id){_confirmAsync('Удалить сообщение?',async ok=>{if(!ok)return;const {data,error}=await sb.from('typo_reports').delete().eq('id',id).select('id');if(error||!data?.length){_alert('Сообщение не удалено.');return;}renderAdminTypos();});}

// ═══ ПОДПИСКИ НА КНИГИ ═══
function getSubs(){ return _cache['subs']||[]; }
function isSubbed(bookId){ return getSubs().some(x=>String(x)===String(bookId)); }
function subBtn(bookId){
  return '<button class="btn-plain" id="sub-btn-'+bookId+'" onclick="toggleSub('+bookId+')">'+(isSubbed(bookId)?'🔕 Отписаться':'🔔 Подписаться')+'</button>';
}
let _subSaving=false;
async function toggleSub(bookId){
  if(!currentUser){openAuthModal('login');return;}
  if(_subSaving)return;_subSaving=true;
  const uid=currentUser.uid,subs=getSubs().filter(x=>String(x)!==String(bookId));
  if(!isSubbed(bookId))subs.push(Number(bookId));
  try{
    const {data,error}=await sb.from('users').update({subscriptions:subs}).eq('id',uid).select('subscriptions').single();
    if(error||!data)throw new Error(error?.message||'Сервер не подтвердил сохранение');
    if(currentUser?.uid!==uid)return;
    _cache['subs']=Array.isArray(data.subscriptions)?data.subscriptions:[];
    document.querySelectorAll('#sub-btn-'+Number(bookId)).forEach(b=>b.textContent=isSubbed(bookId)?'🔕 Отписаться':'🔔 Подписаться');
    loadNotifs();
  }catch(e){_alert('Не удалось сохранить подписку: '+e.message);}finally{_subSaving=false;}
}

// ═══ ПРОДОЛЖИТЬ ЧТЕНИЕ ═══
function getLastChapId(bookId){
  const rp=getRP();
  const local=readerLocalMap('_readPos')[bookId],remote=rp['pos_'+bookId];
  const latest=[local,remote].filter(x=>x?.ch).sort((a,b)=>(Number(b.t)||0)-(Number(a.t)||0))[0];if(latest)return latest.ch;
  if(rp['last_'+bookId]) return rp['last_'+bookId];
  return readerLocalMap('_lastCh')[bookId]||null;
}
function continueBtn(bookId,cls){
  const id=getLastChapId(bookId); if(!id) return '';
  const chs=getChapters(bookId);
  const idx=chs.findIndex(c=>String(c.id)===String(id)); if(idx<0) return '';
  // если глава дочитана и есть следующая — предлагаем следующую
  return '<button class="'+cls+'" onclick="closeBookModal();_navStack.length=0;_navStack.push({type:\'main\'});openChapter('+bookId+','+idx+')">▶ Продолжить: '+esc(chs[idx].title.length>40?chs[idx].title.slice(0,40)+'…':chs[idx].title)+'</button>';
}
// ═══ СПИСОК ГЛАВ: поиск + страницы по 50 ═══
const CH_PAGE=50;
let _chList={bookId:null,q:'',page:-1};
let _chSearchTimer=null;
function chSearch(v){
  clearTimeout(_chSearchTimer);
  _chSearchTimer=setTimeout(()=>{ _chList.q=v.trim(); _chList.page=0; renderChaptersList(_chList.bookId); },200);
}
function chPage(p){ _chList.page=p; renderChaptersList(_chList.bookId); const l=document.getElementById('chapters-list'); if(l) try{l.scrollIntoView({behavior:'smooth'});}catch(_){} }
function renderChaptersList(bookId){
  if(_chList.bookId!==bookId) _chList={bookId:bookId,q:'',page:-1};
  const all=getChapters(bookId);
  const isAdmin=currentUser&&currentUser.role==='admin';
  const readCount=getRP()[bookId]||0;
  const list=document.getElementById('chapters-list');
  if(!all.length){const msg=_chapterCatalogStatus==='loading'?'Загружаем оглавление…':_chapterCatalogStatus==='error'?'Не удалось загрузить оглавление. Повторите попытку.':'Глав пока нет.';list.innerHTML='<li style="color:var(--muted);padding:20px 0">'+msg+(_chapterCatalogStatus==='error'?' <button class="btn-plain" onclick="loadSiteData()">Повторить</button>':'')+'</li>';return;}
  const q=(_chList.q||'').toLowerCase();
  const items=all.map((ch,idx)=>({ch,idx})).filter(x=>!q||(x.ch.title||'').toLowerCase().includes(q)||String(x.idx+1)===q);
  const pages=Math.max(1,Math.ceil(items.length/CH_PAGE));
  if(_chList.page<0){ // по умолчанию — страница с последней читаемой главой
    const last=getLastChapId(bookId);
    const li=last?items.findIndex(x=>String(x.ch.id)===String(last)):-1;
    _chList.page=li>=0?Math.floor(li/CH_PAGE):0;
  }
  if(_chList.page>=pages) _chList.page=pages-1;
  const slice=items.slice(_chList.page*CH_PAGE,(_chList.page+1)*CH_PAGE);
  let html=slice.length?slice.map(({ch,idx})=>
    '<li>'+
      '<span class="chapter-link" onclick="openChapter('+bookId+','+idx+')" style="'+(idx<readCount?'color:var(--muted)':'')+'">' +
        esc(ch.title)+
        (isScheduled(ch)?'<span class="badge-new" style="background:var(--muted)">⏰ '+esc(fmtDateTime(ch.publish_at))+'</span>':(isNew(ch)?'<span class="badge-new">Новая</span>':''))+
        (isFreePreviewChapter(bookId,idx)?' <span style="color:var(--gold);font-size:0.78rem;white-space:nowrap">Бесплатно</span>':(!isAdmin&&!isBookUnlocked(bookId)?' <span style="color:var(--muted);font-size:0.78rem;white-space:nowrap">🔒 Платная</span>':''))+
        (idx<readCount?' <span style="color:var(--gold);font-size:0.75rem">✓</span>':'')+
      '</span>'+
      '<span class="chapter-date">'+esc(ch.date)+'</span>'+
      (isAdmin?'<button class="btn-sm" onclick="adminEditChapterFromReader('+bookId+','+idx+')">✎</button>'+
               '<button class="btn-sm danger" onclick="adminDeleteChapter('+bookId+',\''+jsq(ch.id)+'\')">✕</button>':'')+
    '</li>'+
    (!isAdmin&&!isBookUnlocked(bookId)&&isFreePreviewChapter(bookId,idx)&&firstLockedChapter(bookId)===idx+1?'<li style="display:block;padding:18px 0"><div class="locked-notice" style="margin:0"><p>Бесплатный отрывок заканчивается здесь.</p>'+previewPurchaseButton(bookId,idx+1,'Продолжить чтение →')+'</div></li>':'')).join(''):'<li style="color:var(--muted);padding:20px 0">Ничего не найдено.</li>';
  if(pages>1){
    let opts='';
    for(let i=0;i<pages;i++){ const a=i*CH_PAGE+1, z=Math.min((i+1)*CH_PAGE,items.length); opts+='<option value="'+i+'"'+(i===_chList.page?' selected':'')+'>'+(q?a+'–'+z:'Главы '+(items[i*CH_PAGE].idx+1)+'–'+(items[z-1].idx+1))+'</option>'; }
    html+='<li style="justify-content:center;gap:10px;border-bottom:none;padding-top:20px">'+
      '<button class="btn-sm" '+(_chList.page===0?'disabled style="opacity:0.4"':'')+' onclick="chPage('+(_chList.page-1)+')">←</button>'+
      '<select onchange="chPage(+this.value)" style="background:var(--form-bg);border:1px solid var(--divider);color:var(--ink);padding:5px 8px;font-family:\'EB Garamond\',serif">'+opts+'</select>'+
      '<button class="btn-sm" '+(_chList.page>=pages-1?'disabled style="opacity:0.4"':'')+' onclick="chPage('+(_chList.page+1)+')">→</button></li>';
  }
  list.innerHTML=html;
}
function _oldRenderChaptersList(bookId){
  const chs=getChapters(bookId);
  const isAdmin=currentUser&&currentUser.role==='admin';
  const readCount=getRP()[bookId]||0;
  const list=document.getElementById('chapters-list');
  if(!chs.length){list.innerHTML='<li style="color:var(--muted);padding:20px 0">Глав пока нет.</li>';return;}
  list.innerHTML=chs.map((ch,idx)=>
    '<li>'+
      '<span class="chapter-link" onclick="openChapter('+bookId+','+idx+')" style="'+(idx<readCount?'color:var(--muted)':'')+'">' +
        esc(ch.title)+
        (isNew(ch)?'<span class="badge-new">Новая</span>':'')+
        (idx<readCount?' <span style="color:var(--gold);font-size:0.75rem">✓</span>':'')+
      '</span>'+
      '<span class="chapter-date">'+esc(ch.date)+'</span>'+
      (isAdmin?'<button class="btn-sm" onclick="adminEditChapterFromReader('+bookId+','+idx+')">✎</button>'+
               '<button class="btn-sm danger" onclick="adminDeleteChapter('+bookId+',\''+jsq(ch.id)+'\')">✕</button>':'')+
    '</li>').join('');
}

// ═══ READER SETTINGS ══════════════════════════
let onlinePager=null;
function setupOnlinePager(){if(!onlinePager&&window.ReaderPager){onlinePager=window.ReaderPager.attach(document.getElementById('chapter-content'),{onChange:()=>{updateReadProgress();flushReadPosition();},onEdge:d=>{const i=currentChapIdx+d;if(i>=0&&i<getChapters(currentBookId).length)openChapter(currentBookId,i);}});}return onlinePager;}
const onlineFonts={serif:'EB Garamond,Georgia,serif',sans:'Arial,Helvetica,sans-serif',system:'system-ui,Roboto,sans-serif',times:'"Times New Roman",serif',verdana:'Verdana,sans-serif',mono:'monospace'};
const onlineColors={light:['#fafafa','#252525'],sepia:['#f4ead5','#423526'],dark:['#201d1b','#eaded0'],black:['#000','#dedede']};
function applyRS(preserve=false){
 const c=document.getElementById('chapter-content');if(!c)return;
 const pg=setupOnlinePager(),a=preserve&&_posChapter?currentReadAnchor():null;
 const clamp=(v,d,min,max)=>Number.isFinite(Number(v))?Math.max(min,Math.min(max,Number(v))):d;
 RS.fontSize=clamp(RS.fontSize,18,12,74);RS.lineHeight=clamp(RS.lineHeight,2.05,1,2.6);RS.weight=clamp(RS.weight,400,400,700);RS.brightness=clamp(RS.brightness,100,50,100);RS.margin=clamp(RS.margin,12,0,48);RS.paragraph=clamp(RS.paragraph,1,.4,1.6);
 if(!Object.prototype.hasOwnProperty.call(onlineFonts,RS.fontFamily))RS.fontFamily='serif';
 if(!['left','justify','right'].includes(RS.alignment))RS.alignment='justify';
 if(!['vertical','horizontal'].includes(RS.mode))RS.mode='vertical';
 if(!['site','light','sepia','dark','black'].includes(RS.readerTheme))RS.readerTheme='site';
 c.style.fontSize=RS.fontSize+'px';c.style.lineHeight=RS.lineHeight;c.style.fontFamily=onlineFonts[RS.fontFamily];c.style.fontWeight=RS.weight;c.style.filter='brightness('+(RS.brightness/100)+')';c.style.setProperty('--page-inset',RS.margin+'px');
 c.style.paddingInline=RS.margin+'px';c.style.backgroundColor=onlineColors[RS.readerTheme]?.[0]||'';c.style.color=onlineColors[RS.readerTheme]?.[1]||'';
 c.querySelectorAll('p').forEach(p=>{p.style.fontSize=RS.fontSize+'px';p.style.lineHeight=RS.lineHeight;p.style.textAlign=RS.alignment;p.style.marginBottom=RS.paragraph+'em';});
 if(c.parentElement?.classList.contains('page-viewport'))c.parentElement.style.setProperty('--page-inset',RS.margin+'px');
 if(pg){const ready=document.getElementById('page-chapter')?.classList.contains('active')&&!!c.querySelector('p[data-p]');pg.mode(ready&&RS.mode==='horizontal',{para:a?.p||0,fraction:a?.f||0});if(pg.isEnabled()&&!pg.validLayout()){pg.mode(false);RS.mode='vertical';}}
 try{localStorage.setItem('rs',JSON.stringify(RS));}catch(_){}
 for(const [id,key] of Object.entries({'rs-mode':'mode','rs-weight':'weight','rs-brightness':'brightness','rs-margin':'margin','rs-align':'alignment','rs-family':'fontFamily','rs-line':'lineHeight','rs-size':'fontSize','rs-theme':'readerTheme','rs-paragraph':'paragraph'})){const e=document.getElementById(id);if(e)e.value=String(RS[key]);}
 const fv=document.getElementById('rs-fv');if(fv)fv.textContent=RS.fontSize+' px';
 for(const [id,v] of Object.entries({'rs-line-value':RS.lineHeight,'rs-weight-value':RS.weight,'rs-brightness-value':RS.brightness+'%','rs-margin-value':RS.margin+' px','rs-paragraph-value':RS.paragraph+' em'})){const e=document.getElementById(id);if(e)e.textContent=String(v);}
 if(a){if(pg?.isEnabled())pg.restore(a.p,a.f);else if(!document.querySelector('#page-chapter .reader-toolbar[open]')){const p=c.querySelector('p[data-p="'+a.p+'"]');if(p){const r=p.getBoundingClientRect();window.scrollTo(0,Math.max(0,r.top+window.scrollY+r.height*a.f-window.innerHeight*.25));}}flushReadPosition();}
}
function resetOnlineReaderSettings(){RS={fontSize:18,lineHeight:2.05,fontFamily:'serif',weight:400,brightness:100,margin:12,paragraph:1,alignment:'left',mode:'vertical',readerTheme:'site'};applyRS(true);}
function bindReaderControls(){
 const fields={'rs-mode':'mode','rs-weight':'weight','rs-brightness':'brightness','rs-margin':'margin','rs-align':'alignment','rs-family':'fontFamily','rs-line':'lineHeight','rs-size':'fontSize','rs-theme':'readerTheme','rs-paragraph':'paragraph'};
 for(const [id,key] of Object.entries(fields)){const e=document.getElementById(id);if(e){if(e.type==='range')e.oninput=()=>{const o=document.getElementById(id+'-value');if(o)o.textContent=e.value+(key==='brightness'?'%':key==='margin'?' px':key==='paragraph'?' em':'');};e.onchange=()=>{RS[key]=['weight','margin','lineHeight','fontSize','paragraph','brightness'].includes(key)?Number(e.value):e.value;applyRS(true);};}}
}
function toggleReaderNight(){
  const isNight=_currentTheme==='dark'||_currentTheme==='night';
  if(isNight){ let p='light'; try{p=localStorage.getItem('_dayTheme')||'light';}catch(_){} setTheme(p); }
  else { try{localStorage.setItem('_dayTheme',_currentTheme);}catch(_){} setTheme('dark'); }
  const b=document.getElementById('rtb-night'); if(b) b.textContent=(_currentTheme==='dark'||_currentTheme==='night')?'☀ День':'🌙 Ночь';
}
function rsSize(d){ RS.fontSize=Math.min(74,Math.max(12,RS.fontSize+d)); applyRS(true); }
function rsLH(v){ RS.lineHeight=v; applyRS(true); }
function rsFF(v){ RS.fontFamily=v; applyRS(true); }

// Account-bound online highlights. Store only coordinates, paragraph hash and user's note.
let onlineNoteState=null,onlineNoteEpoch=0,onlineNotePending=null;
const onNoteEl=id=>document.getElementById(id);
function onNoteNode(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;}
function onNoteButton(text,fn,primary=false){const e=onNoteNode('button',text,'reader-action'+(primary?' primary':''));e.type='button';e.addEventListener('click',fn);return e;}
function onNoteHash(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return (h>>>0).toString(16).padStart(8,'0');}
function onlineNotesReset(){
 ++onlineNoteEpoch;onlineNoteState=null;onlineNotePending=null;
 for(const id of ['online-note-editor','online-notes-panel']){const el=onNoteEl(id);if(el){el.hidden=true;delete el.dataset.editing;el.replaceChildren();}}
 const c=onNoteEl('chapter-content');if(c){for(const p of c.querySelectorAll('p[data-p]')){const t=paragraphTextRoot(p);for(const m of t.querySelectorAll('mark[data-note-color]'))m.replaceWith(...m.childNodes);t.normalize();}}
}
function onlineNoteValid(st){return st&&onlineNoteState===st&&st.epoch===onlineNoteEpoch&&st.uid===(currentUser?.uid||null)&&document.getElementById('page-chapter')?.classList.contains('active')&&String(_posChapter?.chId)===st.chapter;}
function onlineNoteAuth(el){el.replaceChildren(onNoteNode('h3','Личные заметки'),onNoteNode('p','Войдите или зарегистрируйтесь, чтобы сохранять выделения и заметки в своём аккаунте и открывать их с другого устройства.'));const a=onNoteNode('div',null,'reader-actions');a.append(onNoteButton('Войти',()=>openAuthModal('login'),true),onNoteButton('Регистрация',()=>openAuthModal('register')));el.append(a);}
function onlineNoteParagraph(n){const p=n?.nodeType===1?n:n?.parentElement;return p?.closest('#chapter-content p[data-p]')||null;}
function onlineNoteSelection(){
 const st=onlineNoteState,s=window.getSelection();if(!onlineNoteValid(st)||!s||s.isCollapsed||s.rangeCount!==1)return null;
 const r=s.getRangeAt(0),p=onlineNoteParagraph(r.startContainer),q=onlineNoteParagraph(r.endContainer);if(!p||p!==q)return null;
 const a=document.createRange(),b=document.createRange();a.selectNodeContents(p);b.selectNodeContents(p);a.setEnd(r.startContainer,r.startOffset);b.setEnd(r.endContainer,r.endOffset);
 const start=a.cloneContents().textContent.length,end=b.cloneContents().textContent.length,txt=p.textContent;
 if(end<=start||end-start>10000||!txt.slice(start,end).trim())return null;
 return {paragraph:Number(p.dataset.p),start_offset:start,end_offset:end,text_hash:onNoteHash(txt)};
}
function onlineNotePaint(st){
 if(!onlineNoteValid(st))return;
 const c=onNoteEl('chapter-content');
 for(const p of c.querySelectorAll('p[data-p]')){
  const t=paragraphTextRoot(p),marks=[...t.querySelectorAll('mark[data-note-color]')];for(const m of marks)m.replaceWith(...m.childNodes);if(marks.length)t.normalize();
  const txt=t.textContent,hash=onNoteHash(txt),rows=st.rows.filter(n=>n.paragraph===Number(p.dataset.p)&&n.text_hash===hash&&n.end_offset<=txt.length);
  if(!rows.length)continue;
  const w=document.createTreeWalker(t,NodeFilter.SHOW_TEXT);let n,offset=0,parts=[];while(n=w.nextNode()){parts.push([n,offset]);offset+=n.length;}
  for(const [t,o] of parts){const end=o+t.length,match=rows.filter(x=>x.start_offset<end&&x.end_offset>o);if(!match.length)continue;
   const cuts=[0,t.length];for(const x of match)cuts.push(Math.max(0,x.start_offset-o),Math.min(t.length,x.end_offset-o));const points=[...new Set(cuts)].sort((a,b)=>a-b),f=document.createDocumentFragment();
   for(let i=0;i<points.length-1;i++){const a=points[i],b=points[i+1],x=match.find(v=>v.start_offset<=o+a&&v.end_offset>=o+b);const text=t.data.slice(a,b);if(x){const m=onNoteNode('mark',text);m.dataset.noteColor=x.color;f.append(m);}else f.append(document.createTextNode(text));}t.replaceWith(f);
  }
 }
}
function onlineNoteList(st){
 const panel=onNoteEl('online-notes-panel');if(!panel||!onlineNoteValid(st))return;
 if(!st.uid){onlineNoteAuth(panel);return;}
 panel.replaceChildren(onNoteNode('h3','Заметки к главе'),onNoteNode('p','Выделите фрагмент текста долгим нажатием. Заметки сохраняются в аккаунте.'));
 if(st.error)panel.append(onNoteNode('p','Не удалось загрузить заметки. Проверьте интернет.'),onNoteButton('Повторить',()=>onlineNoteLoad(st)));
 else if(!st.rows.length)panel.append(onNoteNode('p','В этой главе пока нет заметок.'));
 for(const n of st.rows){
  const row=onNoteNode('div',null,'online-note-row'),p=onNoteEl('chapter-content').querySelector('p[data-p="'+n.paragraph+'"]'),valid=p&&onNoteHash(paragraphTextRoot(p).textContent)===n.text_hash;
  const text=valid?paragraphTextRoot(p).textContent.slice(n.start_offset,Math.min(n.end_offset,n.start_offset+180)):null;
  row.append(onNoteNode('p',text?'«'+text+'»':'Фрагмент изменён в новой редакции главы.'),onNoteNode('p',n.note||'Выделение без заметки'));
  const actions=onNoteNode('div',null,'reader-actions');
  if(valid)actions.append(onNoteButton('К фрагменту',()=>{panel.hidden=true;const pg=setupOnlinePager();if(pg?.isEnabled())pg.restore(n.paragraph,0);else p.scrollIntoView({block:'center',behavior:'smooth'});}));
  actions.append(onNoteButton('Изменить',()=>onlineNoteEdit(st,n,n)),onNoteButton('Удалить',async()=>{if(!onlineNoteValid(st)||!confirm('Удалить эту заметку?'))return;try{const r=await sb.from('reader_notes').delete().eq('id',n.id);if(r.error)throw r.error;if(onlineNoteValid(st))await onlineNoteLoad(st);}catch(_){if(onlineNoteValid(st))_alert('Не удалось удалить заметку.');}}));
  row.append(actions);panel.append(row);
 }
}
async function onlineNoteLoad(st){if(!onlineNoteValid(st)||!st.uid)return;try{const r=await sb.from('reader_notes').select('id,paragraph,start_offset,end_offset,text_hash,color,note,created_at').eq('chapter_id',st.chapter).eq('user_id',st.uid).order('created_at',{ascending:false}).limit(500);if(!onlineNoteValid(st))return;if(r.error)throw r.error;st.rows=Array.isArray(r.data)?r.data:[];st.error=false;onlineNotePaint(st);onlineNoteList(st);}catch(_){if(onlineNoteValid(st)){st.error=true;onlineNoteList(st);}}}
function onlineNoteEdit(st,range,existing=null){
 if(!onlineNoteValid(st))return;const el=onNoteEl('online-note-editor');if(!el)return;onlineNotePending=null;el.hidden=false;el.dataset.editing='true';el.replaceChildren();
 const close=()=>{el.hidden=true;delete el.dataset.editing;el.replaceChildren();onlineNotePending=null;window.getSelection()?.removeAllRanges();};
 if(!st.uid){onlineNoteAuth(el);el.append(onNoteButton('Закрыть',close));return;}
 const title=onNoteNode('strong',existing?'Изменить заметку':'Сохранить выделение'),colors=onNoteNode('div',null,'note-colors'),area=onNoteNode('textarea');area.maxLength=1000;area.placeholder='Заметка (необязательно)';area.setAttribute('aria-label','Текст заметки');area.value=existing?.note||'';let color=existing?.color||'gold';
 for(const [key,name] of [['gold','Жёлтый'],['rose','Розовый'],['mint','Зелёный'],['blue','Голубой']]){const b=onNoteNode('button');b.type='button';b.dataset.color=key;b.setAttribute('aria-label',name);b.setAttribute('aria-pressed',String(color===key));b.onclick=()=>{color=key;for(const x of colors.children)x.setAttribute('aria-pressed',String(x.dataset.color===color));};colors.append(b);}
 const msg=onNoteNode('p','');msg.setAttribute('role','status');
 const save=onNoteButton('Сохранить',async()=>{if(!onlineNoteValid(st)||save.disabled)return;save.disabled=true;msg.textContent='Сохраняем…';
 try{const fields={color,note:area.value.trim()},r=existing?await sb.from('reader_notes').update(fields).eq('id',existing.id):await sb.from('reader_notes').insert({id:crypto.randomUUID(),chapter_id:st.chapter,...range,...fields});if(r.error)throw r.error;if(!onlineNoteValid(st))return;close();await onlineNoteLoad(st);}
 catch(_){if(onlineNoteValid(st)){msg.textContent='Не удалось сохранить. Проверьте подключение и повторите.';save.disabled=false;}}},true);
 const actions=onNoteNode('div',null,'reader-actions');actions.append(save,onNoteButton('Отмена',close));el.append(title,colors,area,msg,actions);
}
function onlineNotesStart(chapter){
 const st={chapter,uid:currentUser?.uid||null,epoch:onlineNoteEpoch,rows:[],error:false};onlineNoteState=st;
 const toggle=onNoteEl('online-notes-toggle');if(toggle)toggle.onclick=()=>{const panel=onNoteEl('online-notes-panel');if(!onlineNoteValid(st))return;panel.hidden=!panel.hidden;if(!panel.hidden){onlineNoteList(st);if(st.uid)onlineNoteLoad(st);}};
 onlineNoteLoad(st);
}
document.addEventListener('selectionchange',()=>{
 const st=onlineNoteState;if(!onlineNoteValid(st))return;const el=onNoteEl('online-note-editor');if(!el)return;
 if(!el.hidden&&el.dataset.editing==='true')return;
 const range=onlineNoteSelection();if(!range){if(onlineNotePending){el.hidden=true;el.replaceChildren();onlineNotePending=null;}return;}
 onlineNotePending=range;el.hidden=false;el.replaceChildren();const btn=onNoteButton('Выделить / заметка',()=>onlineNoteEdit(st,range),true);
 btn.addEventListener('pointerdown',e=>e.preventDefault());el.append(btn,onNoteButton('Закрыть',()=>{el.hidden=true;onlineNotePending=null;window.getSelection()?.removeAllRanges();}));
 const typo=onNoteEl('typo-btn');if(typo&&typo.style.display==='block'){el.append(onNoteButton('Сообщить об опечатке',()=>{el.hidden=true;onlineNotePending=null;openTypoModal();}));typo.style.display='none';}
});

// Related works: deterministic catalog matching, never pretend a book has been fully read.
function renderChapterRecommendations(book,idx,chapters){
 const el=document.getElementById('chapter-recommendations');if(!el)return;el.hidden=true;el.replaceChildren();if(!book||idx!==chapters.length-1)return;
 const tokens=b=>new Set(String([b.genre||'',Array.isArray(b.tags)?b.tags.join(','):b.tags||''].join(',')).toLowerCase().split(/[,;|/]+/).map(x=>x.trim()).filter(Boolean));
 const t=tokens(book),score=b=>{let n=0;if(book.author&&b.author===book.author)n+=4;for(const x of tokens(b))if(t.has(x))n+=2;return n;};
 const picks=getData('books',[]).filter(b=>String(b.id)!==String(book.id)&&getChapters(b.id).length>0).map(b=>({b,s:score(b)})).filter(x=>x.s>0).sort((a,b)=>b.s-a.s||Number(isBookUnlocked(a.b.id))-Number(isBookUnlocked(b.b.id))||Number(b.b.id)-Number(a.b.id)).slice(0,3);
 if(!picks.length)return;
 const h=document.createElement('h3');h.textContent='Что почитать дальше';el.append(h);
 const p=document.createElement('p');p.textContent='Похожие произведения из каталога';el.append(p);
 const grid=document.createElement('div');grid.className='shop-rec-grid';
 for(const {b} of picks){const card=document.createElement('a');card.className='shop-rec-card';card.href=bookUrl(Number(b.id));card.addEventListener('click',e=>{e.preventDefault();openBookDetail(Number(b.id));});const title=document.createElement('strong');title.textContent=b.title;const sub=document.createElement('span');sub.textContent=b.author||'';const info=document.createElement('span');info.className='shop-rec-price';info.textContent=isBookUnlocked(b.id)?'Читать':freePreviewCount(b.id)>0?freePreviewCount(b.id)+' глав бесплатно':Number(b.price)>0?Number(b.price).toLocaleString('ru-RU')+' ₽':'Подробнее';card.append(title,sub,info);grid.append(card);}el.append(grid);el.hidden=false;
}
function resumeShopLogin(){
 if(!currentUser)return false;
 try{const raw=sessionStorage.getItem('shop-return-v1');if(!raw)return false;const u=new URL(raw,location.origin);if(u.origin!==location.origin||!['/shop.html','/pay.html'].includes(u.pathname)){sessionStorage.removeItem('shop-return-v1');return false;}sessionStorage.removeItem('shop-return-v1');location.assign(u.pathname+u.search+u.hash);return true;}catch(_){return false;}
}
// ═══ CHAPTER READER ═══════════════════════════
async function openChapter(bookId,chapIdx){
  const isAdmin0=currentUser&&currentUser.role==='admin';
  const requested=getChapters(bookId)[chapIdx];
  if(!requested)return;
  if(!isAdmin0&&isScheduled(requested)){_alert('Глава будет доступна '+fmtDateTime(requested.publish_at));return;}
  if(!isAdmin0 && !isBookUnlocked(bookId) && !isFreePreviewChapter(bookId,chapIdx)){
    requireBookAccess(bookId, ()=>openChapter(bookId,chapIdx));
    return;
  }
  return _openChapterInner(bookId,chapIdx);
}
let _chapterRequest=0;
async function _openChapterInner(bookId,chapIdx){
  const recommendations=document.getElementById('chapter-recommendations');if(recommendations){recommendations.hidden=true;recommendations.replaceChildren();}
  flushReadPosition();
  onlineNotesReset();
  const request=++_chapterRequest,readerUid=currentUser?.uid||null;
  currentBookId=bookId; currentChapIdx=chapIdx;
  const b=getData('books',[]).find(x=>String(x.id)===String(bookId));
  const chs=getChapters(bookId);
  const ch=chs[chapIdx]; if(!ch)return;
  const isAdmin=currentUser&&currentUser.role==='admin';

  document.getElementById('chapter-nav').innerHTML='';
  document.getElementById('chapter-comments').replaceChildren();document.getElementById('chapter-reactions').replaceChildren();
  ++_commentsLoadId;++_reactionLoadId;_reactChapterId=null;_posChapter=null;clearTimeout(_posTimer);
  document.getElementById('chapter-header').innerHTML=
    '<button class="btn-plain" onclick="goBack()" style="margin-bottom:16px">← К списку глав</button>'+
    '<div class="section-tag">'+esc(b?b.title:'')+'</div>'+
    '<h2>'+esc(ch.title)+'</h2>'+
    '<p style="font-size:0.82rem;color:var(--muted)">'+esc(ch.date)+'<span id="ch-readtime"></span></p>'+
    (isAdmin?'<button class="btn-plain" style="margin-top:8px" onclick="adminEditChapterFromReader('+bookId+','+chapIdx+')">✎ Редактировать</button>':'')+
    '<details class="reader-toolbar"><summary><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="8" cy="18" r="2" fill="currentColor"/></svg>Настройки чтения</summary><div class="reader-options">'+
    '<label>Листание<select id="rs-mode"><option value="vertical">Вертикально</option><option value="horizontal">Горизонтально</option></select></label>'+
    '<label>Тема<select id="rs-theme"><option value="site">Как на сайте</option><option value="light">Светлая</option><option value="sepia">Сепия</option><option value="dark">Тёмная</option><option value="black">Чёрная</option></select></label>'+
    '<label>Шрифт<select id="rs-family"><option value="serif">Книжный</option><option value="sans">Arial</option><option value="system">Системный</option><option value="times">Times New Roman</option><option value="verdana">Verdana</option><option value="mono">Моноширинный</option></select></label>'+
    '<label>Размер текста<span class="reader-stepper"><button type="button" aria-label="Уменьшить шрифт" onclick="rsSize(-1)">−</button><output id="rs-fv"></output><button type="button" aria-label="Увеличить шрифт" onclick="rsSize(1)">+</button></span></label>'+
    '<label><span class="reader-field-title">Яркость <output id="rs-brightness-value"></output></span><input id="rs-brightness" type="range" min="50" max="100" step="5"></label>'+
    '<label><span class="reader-field-title">Жирность <output id="rs-weight-value"></output></span><input id="rs-weight" type="range" min="400" max="700" step="100"></label>'+
    '<label><span class="reader-field-title">Межстрочный <output id="rs-line-value"></output></span><input id="rs-line" type="range" min="1" max="2.6" step="0.05"></label>'+
    '<label>Выравнивание<select id="rs-align"><option value="left">Слева</option><option value="justify">По ширине</option><option value="right">Справа</option></select></label>'+
    '<label><span class="reader-field-title">Поля <output id="rs-margin-value"></output></span><input id="rs-margin" type="range" min="0" max="48" step="4"></label>'+
    '<label><span class="reader-field-title">Абзацы <output id="rs-paragraph-value"></output></span><input id="rs-paragraph" type="range" min="0.4" max="1.6" step="0.2"></label>'+
    '</div><div class="reader-settings-bottom"><button type="button" class="reader-action" onclick="resetOnlineReaderSettings()">Сбросить</button><button type="button" class="reader-action primary" onclick="this.closest(\'details\').open=false">Готово</button></div></details><div class="reader-actions"><button type="button" class="reader-action" id="online-notes-toggle">Заметки</button><button class="reader-action" onclick="shareChapter('+Number(bookId)+',\''+jsq(ch.id)+'\',\''+jsq(ch.title)+'\')">Поделиться</button></div><section id="online-notes-panel" class="online-notes-panel" hidden></section><section id="online-note-editor" class="online-note-editor" hidden></section>';
  bindReaderControls();
  onlinePager?.mode(false);

  // Загружаем полный текст главы (доступно всем — anon RLS должна разрешать SELECT)
  const loadingBody=document.getElementById('chapter-content');loadingBody.classList.remove('protected','copy-guarded');loadingBody.style.backgroundImage='';loadingBody.innerHTML='<p style="color:var(--muted)">Загрузка...</p>';
  let _rpc;
  try{_rpc=await sb.rpc('get_chapter_text',{p_chapter_id:String(ch.id),p_code:getBookCode(bookId)});}
  catch(e){_rpc={data:null,error:{message:e?.message||'Ошибка подключения'}};}
  if(request!==_chapterRequest||readerUid!==(currentUser?.uid||null))return;
  const chErr=_rpc.error; const chFull=Array.isArray(_rpc.data)?_rpc.data[0]:_rpc.data;
  if((chErr&&/no_access/.test(chErr.message||''))||(chFull&&chFull.text==='__NO_ACCESS__')){ forgetBookCode(bookId);requireBookAccess(bookId,()=>openChapter(bookId,chapIdx));showMsg(document.getElementById('access-msg'),'Доступ не подтверждён. Введите актуальный код.','error');return; }
  if(chErr){
    console.error('chapter text load error:', chErr);
    // Если RLS блокирует — предлагаем войти, иначе показываем ошибку
    if(chErr.code === 'PGRST301' || chErr.message?.includes('policy') || chErr.message?.includes('permission')){
      document.getElementById('chapter-content').innerHTML=
        '<div class="locked-notice" style="margin-top:0">'+
          'Для чтения глав необходимо <a onclick="openAuthModal(\'login\')">войти</a> или '+
          '<a onclick="openAuthModal(\'register\')">зарегистрироваться</a>.'+
        '</div>';
    } else if(/rate_limited/.test(chErr.message||'')){
      document.getElementById('chapter-content').innerHTML='<div class="locked-notice" style="margin-top:0">Вы открыли слишком много глав за короткое время. Подождите несколько минут и попробуйте снова.</div>';
    } else {
      document.getElementById('chapter-content').innerHTML='<p style="color:var(--red)">Ошибка загрузки главы: '+esc(chErr.message)+'</p><button class="btn-plain" onclick="openChapter('+Number(bookId)+','+Number(chapIdx)+')">Повторить загрузку</button>';
    }
    showPageRaw('chapter');
    return;
  }
  // Если текст не вернулся
  if(!chFull){
    // null без ошибки = RLS заблокировала, но не вернула ошибку (anon SELECT запрещён)
    if(!currentUser){
      document.getElementById('chapter-content').innerHTML=
        '<div class="locked-notice" style="margin-top:0">'+
          'Для чтения глав необходимо <a onclick="openAuthModal(\'login\')" style="color:var(--red);cursor:pointer;text-decoration:underline">войти</a> или '+
          '<a onclick="openAuthModal(\'register\')" style="color:var(--red);cursor:pointer;text-decoration:underline">зарегистрироваться</a>.'+
        '</div>';
    } else {
      document.getElementById('chapter-content').innerHTML='<p style="color:var(--muted)">Текст главы пока не добавлен.</p>';
    }
    applyRS();
    showPageRaw('chapter');
    return;
  }
  if(!chFull.text){
    document.getElementById('chapter-content').innerHTML='<p style="color:var(--muted)">Текст главы пока не добавлен.</p>';
    applyRS();
    showPageRaw('chapter');
    return;
  }
  markRead(bookId,chapIdx,ch.id);
  recordCatalogStage(bookId,'read');
  trackPreviewBoundary(bookId,chapIdx);
  const _paid=!!(b&&b.access_enabled);
  const guestMark=_paid&&!currentUser?wmDecode(String(chFull.text||'')).find(h=>/^f[0-9a-f]{32}$/.test(h)):null;
  const _wm=_paid?wmEncode(currentUser?String(currentUser.uid).replace(/-/g,''):guestMark||'guest'):'';
  // The server already marks the raw paid response. Reapply the same legacy display mark
  // at its previous position so existing paragraph hashes and reading positions stay stable.
  const fullText = _wm?String(chFull.text||'').split(_wm).join(''):chFull.text;
  const imgHtml = safeImg(chFull.img) ? '<img src="'+safeImg(chFull.img)+'" class="chapter-img" alt="">' : '';
  const paras=(fullText||'').split('\n\n').map(p=>p.trim()).filter(Boolean);
  const chapterHtml=paras.map((t,i)=>{
    let h=esc(t).replace(/\n/g,'<br>');
    if(_wm&&i%4===0){ const k=h.indexOf(' ',Math.min(40,h.length>>1)); h=k>0?h.slice(0,k)+_wm+h.slice(k):h+_wm; }
    return '<p data-p="'+i+'">'+h+'</p>';
  }).join('');
  const _cc=document.getElementById('chapter-content');
  const _protect=_paid&&!(currentUser&&currentUser.role==='admin');
  _cc.classList.toggle('protected',_protect);
  _cc.classList.toggle('copy-guarded',_protect);
  if(_protect&&currentUser){
    const _e=String(currentUser.email).replace(/[<>&"]/g,'');
    const _svg='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><text x="10" y="120" transform="rotate(-20 160 100)" font-family="sans-serif" font-size="13" fill="rgba(120,90,60,0.07)">'+_e+'</text></svg>';
    _cc.style.backgroundImage='url("data:image/svg+xml;utf8,'+encodeURIComponent(_svg)+'")';
  } else _cc.style.backgroundImage='';
  renderChapterBody(_cc,imgHtml,chapterHtml,_protect);
  // ≈ время чтения (≈180 слов/мин)
  const words=(fullText.match(/\S+/g)||[]).length;
  const rt=document.getElementById('ch-readtime');
  if(rt) rt.textContent=' · ≈ '+Math.max(1,Math.round(words/180))+' мин чтения';
  _posRestoring=true;_posChapter={bookId:bookId,chId:String(ch.id),total:paras.length};
  setTimeout(()=>{if(_posChapter?.chId===String(ch.id)&&_posChapter?.bookId===bookId)restoreReadPos(bookId,ch.id);},60);

  const nav=document.getElementById('chapter-nav');
  const previewEnd=!isAdmin&&!isBookUnlocked(bookId)&&isFreePreviewChapter(bookId,chapIdx)&&firstLockedChapter(bookId)===chapIdx+1;
  nav.innerHTML=
    (chapIdx>0?'<button class="btn-plain" onclick="openChapter('+bookId+','+(chapIdx-1)+')">← Предыдущая</button>':'<span></span>')+
    (previewEnd?'<div style="text-align:right"><p style="color:var(--muted);font-size:0.9rem;margin:0 0 8px">Вы прочитали бесплатный отрывок.</p>'+previewPurchaseButton(bookId,chapIdx+1,'Продолжить чтение →')+(b&&b.price?'<p style="color:var(--muted);font-size:0.85rem;margin:6px 0 0">Полный доступ: '+esc(Number(b.price).toLocaleString('ru-RU'))+' ₽</p>':'')+'</div>':
    (chapIdx<chs.length-1?'<button class="btn-plain filled" onclick="openChapter('+bookId+','+(chapIdx+1)+')">Следующая →</button>':''));

  renderChapterRecommendations(b,chapIdx,chs);
  const key=bookId+'_'+ch.id;
  document.getElementById('chapter-comments').replaceChildren();document.getElementById('chapter-reactions').replaceChildren();
  const chPage=document.getElementById('page-chapter');
  if(!chPage||!chPage.classList.contains('active')){
    _navStack.push({type:'book',bookId});
  }
  try{history.pushState({page:'chapter',bookId,chapIdx},'',chapterUrl(bookId,ch.id));}catch(_){}
  showPageRaw('chapter');
  applyRS();
  onlineNotesStart(String(ch.id));
  loadCommentsForChapter(key,bookId,ch.id);renderReactions(String(ch.id));
}

// ═══ НАВИГАЦИЯ ════════════════════════════════
let _appReady=false;
// ═══ ЗАКЛАДКА НА АБЗАЦЕ ═══
let _posChapter=null, _posTimer=null, _posDbTimer=null, _posRestoring=false;
let _accessRecheckBusy=false;
async function recheckCurrentReadingAccess(){
  if(_accessRecheckBusy||document.hidden||navigator.onLine===false)return;
  const reading=document.getElementById('page-chapter')?.classList.contains('active');
  const onBook=document.getElementById('page-book')?.classList.contains('active');
  if(!reading&&!onBook)return;
  const bookId=currentBookId,idx=currentChapIdx,uid=currentUser?.uid||null,request=_chapterRequest,pos=_posChapter;
  const book=getData('books',[]).find(b=>String(b.id)===String(bookId));
  if(!book?.access_enabled||currentUser?.role==='admin'||(reading&&(!pos||isFreePreviewChapter(bookId,idx)))||(!reading&&!isBookUnlocked(bookId)))return;
  _accessRecheckBusy=true;
  try{
    const r=await sb.rpc('check_reading_access',{p_book_id:Number(bookId),p_code:getBookCode(bookId)});
    if(r.error||r.data!==false||uid!==(currentUser?.uid||null)||request!==_chapterRequest||String(currentBookId)!==String(bookId))return;
    if(reading&&(!document.getElementById('page-chapter')?.classList.contains('active')||_posChapter!==pos))return;
    if(!reading&&!document.getElementById('page-book')?.classList.contains('active'))return;
    forgetBookCode(bookId);
    if(hasPermanentBookAccess(bookId))_cache['access']=(_cache['access']||[]).filter(id=>String(id)!==String(bookId));
    if(reading){
      flushReadPosition(true);
      const content=document.getElementById('chapter-content');if(content){content.replaceChildren();content.style.backgroundImage='';}
      document.getElementById('chapter-nav')?.replaceChildren();
      _navStack.length=0;_navStack.push({type:'main'});
      showPageRaw('book');
      try{history.replaceState({page:'book',bookId},'',bookUrl(bookId));}catch(_){}
    }
    renderBookHeader(book);renderChaptersList(bookId);
    if(reading){requireBookAccess(bookId,()=>openChapter(bookId,idx));showMsg(document.getElementById('access-msg'),'Срок действия кода закончился. Введите актуальный код.','error');}
  }catch(_){/* A network failure is not a confirmed revocation. */}
  finally{_accessRecheckBusy=false;}
}
setInterval(recheckCurrentReadingAccess,60000);
window.addEventListener('focus',recheckCurrentReadingAccess);
window.addEventListener('online',recheckCurrentReadingAccess);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)recheckCurrentReadingAccess();});
function _posStore(){return readerLocalMap('_readPos');}
function readAnchor(bookId,chId){
  const local=_posStore()[bookId];
  const acc=getRP()['pos_'+bookId];
  const pick=[local,acc].filter(x=>x&&String(x.ch)===String(chId)).sort((a,b)=>(b.t||0)-(a.t||0))[0];
  return pick&&Number.isSafeInteger(Number(pick.p))&&Number(pick.p)>=0?pick:null;
}
function getReadPos(bookId,chId){return Number(readAnchor(bookId,chId)?.p)||0;}
function currentParaIdx(){
  const ps=document.querySelectorAll('#chapter-content p[data-p]');
  const line=window.innerHeight*0.25;
  let idx=0;
  for(const p of ps){ if(p.getBoundingClientRect().top<=line) idx=+p.dataset.p; else break; }
  return idx;
}
function currentReadAnchor(){
 if(onlinePager?.isEnabled()){const a=onlinePager.anchor();return {p:a.para,f:a.fraction};}
 const p=currentParaIdx(),el=document.querySelector('#chapter-content p[data-p="'+p+'"]');
 const r=el?.getBoundingClientRect();return {p,f:r&&r.height>0?Math.max(0,Math.min(.99,(window.innerHeight*.25-r.top)/r.height)):0};
}
function flushReadPosition(send=false){
 if(_posRestoring||!_posChapter||!document.getElementById('page-chapter')?.classList.contains('active'))return;
 const {bookId,chId}= _posChapter, uid=currentUser?.uid||null;
 const entry={ch:chId,...currentReadAnchor(),t:Date.now()};
 const st=_posStore();st[bookId]=entry;
 try{localStorage.setItem(readerStorageKey('_readPos'),JSON.stringify(st));}catch(_){}
 if(uid){const rp=getRP();rp['pos_'+bookId]=entry;rp['last_'+bookId]=chId;_cache['rp']=rp;
 clearTimeout(_posDbTimer);if(send)sendReaderPosition(uid,bookId,entry);else _posDbTimer=setTimeout(()=>{_posDbTimer=null;if(currentUser?.uid===uid)sendReaderPosition(uid,bookId,entry);},8000);}
 return entry;
}
function saveReadPosThrottled(){flushReadPosition();}
function restoreReadPos(bookId,chId){
 const anchor=readAnchor(bookId,chId);if(onlinePager&&RS.mode==='horizontal'){onlinePager.mode(true,{para:anchor?.p||0,fraction:anchor?.f||0});_posRestoring=false;return;}if(!anchor){_posRestoring=false;return;}
 const p=Number(anchor.p)||0,f=Math.max(0,Math.min(.99,Number(anchor.f)||0));
 if(!p&&!f){_posRestoring=false;return;}
 const el=document.querySelector('#chapter-content p[data-p="'+p+'"]');if(!el){_posRestoring=false;return;}
 _posRestoring=true;const r=el.getBoundingClientRect();
 window.scrollTo({top:Math.max(0,r.top+window.scrollY+r.height*f-window.innerHeight*.25),behavior:'auto'});
 const current=_posChapter;
 requestAnimationFrame(()=>{if(_posChapter===current)_posRestoring=false;});
 showPosToast();
}
function showPosToast(){
  let t=document.getElementById('pos-toast');
  if(!t){
    t=document.createElement('div'); t.id='pos-toast';
    t.style.cssText='position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:1003;background:var(--modal-bg);color:var(--ink);border:1px solid var(--gold);padding:10px 14px;display:flex;gap:12px;align-items:center;font-size:0.9rem;box-shadow:0 10px 30px -12px rgba(0,0,0,0.4);border-radius:3px;max-width:92vw';
    document.body.appendChild(t);
  }
  t.innerHTML='<span>📖 Продолжаем с места, где вы остановились</span><button class="btn-sm" onclick="window.scrollTo({top:0,behavior:\'smooth\'});this.parentNode.remove()">В начало</button>';
  clearTimeout(t._h); t._h=setTimeout(()=>{ if(t.parentNode) t.remove(); },5000);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushReadPosition(true);});
window.addEventListener('pagehide',()=>flushReadPosition(true));
function updateReadProgress(){
  const bar=document.getElementById('read-progress'); if(!bar) return;
  const pg=document.getElementById('page-chapter');
  if(!pg||!pg.classList.contains('active')){ bar.style.display='none'; return; }
  const content=document.getElementById('chapter-content');
  const start=content.offsetTop, end=start+content.offsetHeight-window.innerHeight;
  const pct=onlinePager?.isEnabled()?onlinePager.progress():end<=start?100:Math.min(100,Math.max(0,(window.scrollY-start)/(end-start)*100));
  bar.style.display='block'; bar.style.width=pct+'%';
}
let _sectionJump=null;
function cancelSectionJump(){
  if(_sectionJump){cancelAnimationFrame(_sectionJump.frame);_sectionJump=null;}
}
function markNavSection(sec){
  document.querySelectorAll('#nav-main-links a').forEach(a=>{const active=a.id==='nav-'+sec;a.classList.toggle('active',active);if(active)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current');});
}
function jumpToSection(target,animate=false){
  if(!target)return;
  cancelSectionJump();
  target.querySelectorAll('.fade-in').forEach(el=>el.classList.add('visible'));
  const position=()=>Math.max(0,Math.min(target.getBoundingClientRect().top+window.scrollY,document.documentElement.scrollHeight-window.innerHeight));
  const destination=position(),from=window.scrollY;
  if(!animate||window.matchMedia('(prefers-reduced-motion: reduce)').matches||Math.abs(destination-from)<3){window.scrollTo({top:destination,behavior:'auto'});return;}
  const duration=Math.min(520,Math.max(260,Math.abs(destination-from)*.10));
  const ticket={frame:0,start:performance.now()};_sectionJump=ticket;
  function tick(now){
    if(_sectionJump!==ticket)return;
    if(!target.isConnected||!target.closest('.page')?.classList.contains('active')){cancelSectionJump();return;}
    const t=Math.max(0,Math.min(1,(now-ticket.start)/duration)),ease=t*t*(3-2*t);
    window.scrollTo({top:from+(position()-from)*ease,behavior:'auto'});
    if(t<1)ticket.frame=requestAnimationFrame(tick);else _sectionJump=null;
  }
  ticket.frame=requestAnimationFrame(tick);
}
for(const type of ['touchstart','wheel','pointerdown','keydown'])window.addEventListener(type,cancelSectionJump,{passive:true,capture:true});
function showPageRaw(name,options={}){
  cancelSectionJump();
  if(name!=='chapter'){onlineNotesReset();flushReadPosition(true);onlinePager?.mode(false);const body=document.getElementById('chapter-content');if(body&&(body.classList.contains('protected')||body.classList.contains('copy-guarded'))){body.replaceChildren();body.classList.remove('protected','copy-guarded');body.style.backgroundImage='';}++_chapterRequest;++_commentsLoadId;++_reactionLoadId;_reactChapterId=null;_posChapter=null;clearTimeout(_posTimer);}
  if(name!=='forum-thread'){++_forumLoadId;unsubForumPosts();_currentThreadId=null;_forumAttachFiles.reply=[];}
  if(name!=='profile'){resetProfilePasswordForm();resetAdminMfaSetup();const w=document.getElementById('translator-workspace');if(w){w.hidden=true;w.replaceChildren();}}
  if(name!=='admin')clearExtendedAdmin();
  if(name!=='chapter'){ const t=document.getElementById('typo-btn'); if(t)t.style.display='none'; }
  setTimeout(updateReadProgress,0);
  // Уходим со страницы главы — закрываем канал комментариев
  if(name !== 'chapter' && _commentsChannel){
    try{sb.removeChannel(_commentsChannel);}catch(_){}
    _commentsChannel=null;
    _commentsRealtimeBusy=false;
  }
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.getElementById('page-'+name).classList.add('active');
  closeBurger();if(!options.keepScroll)window.scrollTo({top:0,behavior:'auto'});
}
function showPage(name){
  _navStack.length=0;
  showPageRaw(name);
  try{history.pushState({page:name,idx:0},'',baseUrl());}catch(_){}
}
function goBack(){
  const prev=_navStack.pop();
  if(!prev){ showPage('main'); return; }
  if(prev.type==='forum'){unsubForumPosts();showSection('forum');return;}
  if(prev.type==='saved'){showSection('saved');return;}
  if(prev.type==='main'){
    showPageRaw('main');
    try{history.replaceState({page:'main'},'',baseUrl());}catch(_){}
  } else if(prev.type==='book'){
    const bookId=prev.bookId||currentBookId;
    const b=getData('books',[]).find(x=>String(x.id)===String(bookId)); if(!b)return showPageRaw('main');
    renderBookHeader(b);
    renderChaptersList(bookId);
    showPageRaw('book');
    try{history.replaceState({page:'book',bookId},'',bookUrl(bookId));}catch(_){}
  } else {
    showPageRaw('main');
  }
}
function showSection(sec){
  const target=document.getElementById('sec-'+sec);if(!target)return;
  _navStack.length=0;
  const page=sec==='saved'?'saved':'main';
  const samePage=document.getElementById('page-'+page).classList.contains('active');
  if(page==='saved')renderSaved();
  if(!samePage)showPageRaw(page,{keepScroll:true});else{cancelSectionJump();closeBurger();}
  try{history.replaceState({page,section:sec},'',baseUrl());}catch(_){}
  markNavSection(sec);
  jumpToSection(target,samePage);
  if(!samePage&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches&&typeof target.animate==='function'){
    target.animate([{opacity:.78},{opacity:1}],{duration:180,easing:'ease-out'});
  }
  if(sec==='forum')renderForumThreads();
}

// ═══ NAV RENDER ═══════════════════════════════
function renderNav(){
  const area=document.getElementById('nav-auth-area');
  const mob=document.getElementById('nav-auth-mobile');
  if(!area)return;
  const cur=THEMES.find(t=>t.id===_currentTheme)||THEMES[0];
  const ddOptions=THEMES.map(t=>
    '<button class="theme-option'+(t.id===_currentTheme?' active':'')+'" onclick="setTheme(\''+t.id+'\')">'+
      '<span class="theme-dot" style="background:'+t.dot+'"></span>'+t.label+
    '</button>').join('');
  const tb='<div style="position:relative">'+
    '<button class="theme-toggle" onclick="toggleTheme(\'theme-dropdown\')">'+cur.icon+'<span class="th-lbl"> Тема</span></button>'+
    '<div class="theme-dropdown" id="theme-dropdown">'+ddOptions+'</div>'+
  '</div>';
  const tbm='<div style="position:relative">'+
    '<button class="theme-toggle" onclick="toggleTheme(\'theme-dropdown-mob\')">'+cur.icon+'<span class="th-lbl"> Тема</span></button>'+
    '<div class="theme-dropdown" id="theme-dropdown-mob">'+ddOptions+'</div>'+
  '</div>';
  const bell='<button type="button" class="btn-auth nav-icon-btn" onclick="closeBurger();openNotifModal()" title="Уведомления" aria-label="Уведомления"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg><span data-notif-badge class="nav-notif-count" style="display:none"></span></button>';
  let h='',hm='';
  if(!currentUser&&_navAuthState!=='ready'){
    const pending=_navAuthState==='error'
      ? '<button type="button" class="btn-auth" onclick="retryAccountCheck()" title="Повторить проверку сессии">Повторить проверку</button><button type="button" class="btn-auth primary" onclick="openAuthModal(\'login\')">Войти</button>'
      : '<span class="nav-auth-pending" role="status">Проверяем аккаунт…</span>';
    h=tb+pending;hm=tbm+pending;
  } else if(!currentUser){
    h=tb+bell+'<button class="btn-auth" onclick="openAuthModal(\'login\')">Войти</button>'+
      '<button class="btn-auth primary" onclick="openAuthModal(\'register\')">Регистрация</button>';
    hm=tbm+bell+'<button class="btn-auth" onclick="openAuthModal(\'login\');closeBurger()">Войти</button>'+
      '<button class="btn-auth primary" onclick="openAuthModal(\'register\');closeBurger()">Рег.</button>';
  } else {
    const av=safeImg(currentUser.avatar)?'<img src="'+safeImg(currentUser.avatar)+'">':esc((currentUser.nickname||currentUser.email||'?')[0].toUpperCase());
    const adm=currentUser.role==='admin'?'<button class="btn-auth gold-btn" onclick="initAdminPage()">Админ</button>':'';

    const stats='<button type="button" class="btn-auth nav-icon-btn" onclick="closeBurger();openStatsModal()" title="Статистика" aria-label="Статистика"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V5M4 19h16M8 15v-4M13 15V7M18 15v-7"/></svg></button>';
    const chip='<button type="button" class="user-chip" title="Мой профиль" aria-label="Мой профиль" onclick="showPage(\'profile\');renderProfile();closeBurger()">'+
      '<span class="user-avatar">'+av+'</span>'+
      '<span class="user-chip-name">'+esc(currentUser.nickname||currentUser.email)+'</span></button>';
    h=tb+adm+bell+stats+chip; hm=tbm+adm+bell+stats+chip;
  }
  // Do not replace identical navigation (and its focus/menu state) twice.
  if(area._navMarkup!==h){area.innerHTML=h;area._navMarkup=h;}
  if(mob&&mob._navMarkup!==hm){mob.innerHTML=hm;mob._navMarkup=hm;}
  renderNotifBadge();
}

// ═══ WORKS GRID ═══════════════════════════════
function renderWorksGrid(){
  renderAnalyticsChoice();
  const allBooks=getData('books',[]);
  // New catalog entries first, without changing the order in shared data or admin lists.
  const books=filterCatalog(allBooks).slice().sort((a,b)=>Number(b.id)-Number(a.id));
  const isAdmin=currentUser&&currentUser.role==='admin';
  const grid=document.getElementById('works-grid'); if(!grid)return;
  if(!books.length&&allBooks.length){grid.innerHTML='<p style="color:var(--muted)">По выбранным фильтрам ничего не найдено.</p>';return;}
  if(!books.length){
    if(!_siteLoading&&!_firstLoad){grid.innerHTML='<p style="color:var(--muted)">Каталог пока пуст или недоступен. <button class="btn-plain" onclick="loadSiteData()">Обновить</button></p>';return;}
    grid.innerHTML=Array(4).fill('<div class="work-card skel"><div class="skel-line" style="width:30%;height:14px"></div><div class="skel-line" style="width:45%"></div><div class="skel-line" style="width:85%;height:20px"></div><div class="skel-line" style="width:55%"></div></div>').join('');
    return;
  }
  const cards=books.map(b=>{
    const prog=bookProgress(b.id);
    const hasNew=getChapters(b.id).some(isNew);
    const cover=safeImg(b.cover);
    return '<div class="work-card" onclick="openBookModal('+Number(b.id)+')" style="'+(cover?'position:relative':'')+'">'+(cover?'<img src="'+cover+'" alt="" loading="lazy" decoding="async" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none"><div style="position:absolute;inset:0;background:var(--parchment);opacity:0.88"></div><div style="position:relative">':'')+
      (isAdmin?'<button class="card-edit-btn" onclick="event.stopPropagation();adminEditBookForm('+b.id+')">✎</button>':'')+
      '<div class="work-badge-row"><span class="work-badge">'+esc(b.badge)+'</span>'+(hasNew?'<span class="badge-new">Новая</span>':'')+'</div>'+
      '<div class="work-genre">'+esc(b.genre||'')+'</div>'+
      '<div class="work-title">'+esc(b.title)+'</div>'+
      '<div class="work-author">'+esc(b.author)+'</div>'+translatorCredit(b,true)+
      '<p class="work-desc">'+esc(b.meta||'')+'</p>'+
      (prog.total&&currentUser?'<div class="prog-bar" style="margin-top:10px"><div class="prog-fill" style="width:'+prog.pct+'%"></div></div><div class="prog-label">'+prog.done+'/'+prog.total+' гл.</div>':'')+
      (cover?'</div>':'')+'</div>';
  });
  cards.push('<div class="work-card" style="display:flex;align-items:center;justify-content:center;border-style:dashed;opacity:0.5;cursor:default">'+
    '<div style="text-align:center"><div style="font-size:2rem;color:var(--gold);margin-bottom:8px">＋</div>'+
    '<div style="font-size:0.85rem;color:var(--muted)">Скоро новый перевод</div></div></div>');
  grid.innerHTML=cards.join('');
}

// ═══ BLOG ══════════════════════════════════════
function renderBlogPosts(){
  const posts=getData('blog_posts',[]);
  const list=document.getElementById('blog-posts-list');
  if(!list)return;
  if(!posts.length){
    list.innerHTML='<p style="color:var(--muted)">Записей пока нет.</p>';
    return;
  }
  const isAdmin=currentUser&&currentUser.role==='admin';
  list.innerHTML=posts.map(p=>
    '<div class="blog-post">'+
    '<div class="blog-date"><div class="day">'+esc(p.day||'')+'</div><div class="month">'+esc(p.month||'')+'</div></div>'+
    '<div><div class="blog-title">'+esc(p.title)+'</div><p class="blog-excerpt">'+esc(p.text)+'</p></div>'+
    (isAdmin?'<div class="blog-post-actions"><button class="btn-sm" onclick="adminEditBlogForm(\''+jsq(p.id)+'\')">✎</button><button class="btn-sm danger" onclick="adminDeleteBlog(\''+jsq(p.id)+'\')">✕</button></div>':'')+
    '</div>').join('');
}

// ═══ КОММЕНТАРИИ ══════════════════════════════
let _replyTo=null;
let _commentsChannel=null;

function isCurrentCommentChapter(bookId,chapId){return String(currentBookId)===String(bookId)&&String(getChapters(bookId)[currentChapIdx]?.id)===String(chapId)&&document.getElementById('page-chapter')?.classList.contains('active');}
function renderComments(bookId,chapId){
  if(!isCurrentCommentChapter(bookId,chapId))return;
  const key=bookId+'_'+chapId;
  const isAdmin=currentUser&&currentUser.role==='admin';
  const wrap=document.getElementById('chapter-comments');
  const coms=getData('comments',{})[key]||[];
  let html='<div class="section-tag" style="margin-bottom:16px">Комментарии</div>';
  html+=coms.length?coms.map(c=>{
    const isComAdmin=(c.is_admin===true);
    const comAvatar = c.avatar || (_cache['users']&&c.uid&&_cache['users'][c.uid]&&_cache['users'][c.uid].avatar)||null;
    const replyHtml=c.reply_to_nickname?
      '<div class="comment-reply-quote"><div class="rq-author">↩ '+esc(c.reply_to_nickname)+'</div><div>'+esc((c.reply_to_text||'').slice(0,80))+((c.reply_to_text||'').length>80?'…':'')+'</div></div>':'';
    const canDel=isAdmin||(currentUser&&currentUser.uid===c.uid);
    const replyBtn=currentUser?'<button class="comment-reply-btn" onclick="startReply(\''+jsq(key)+'\',\''+jsq(c.id)+'\',\''+jsq(encodeURIComponent(c.nickname||''))+'\',\''+jsq(encodeURIComponent((c.text||'').slice(0,80)))+'\',\''+jsq(c.uid||'')+'\')">↩ Ответить</button>':'';
    return '<div class="comment" id="com-'+esc(c.id)+'">'+
      '<div class="comment-avatar">'+(comAvatar?'<img src="'+safeImg(comAvatar)+'">':esc((c.nickname||'?')[0]))+'</div>'+
      '<div class="comment-body"><div class="comment-meta">'+
        '<span class="comment-author'+(isComAdmin?' comment-author-admin':'')+'">' +esc(c.nickname||'Аноним')+'</span>'+
        (isComAdmin?'<span class="comment-admin-badge">Админ</span>':'')+
        '<span class="comment-time">'+esc(c.date)+'</span>'+
        (canDel?'<button class="comment-del" onclick="deleteComment(\''+jsq(key)+'\',\''+jsq(c.id)+'\')">✕</button>':'')+
      '</div>'+replyHtml+'<div class="comment-text">'+esc(c.text)+'</div>'+replyBtn+'</div></div>';
  }).join(''):'<p style="color:var(--muted);margin-bottom:20px">Комментариев пока нет.</p>';
  if(currentUser){
    html+='<div style="margin-top:20px" id="comment-form-wrap">'+
      '<div id="reply-indicator" style="display:none" class="reply-form">'+
        '<span style="font-size:0.85rem;color:var(--muted)">Ответ: <strong id="reply-to-name"></strong></span>'+
        '<button class="reply-cancel" onclick="cancelReply()">✕ Отмена</button>'+
      '</div>'+
      '<div class="form-group"><label>Комментарий</label><textarea id="comment-input" style="min-height:80px" placeholder="Напишите что-нибудь..."></textarea></div>'+
      '<button class="btn-plain filled" onclick="postComment(\''+jsq(key)+'\')">Отправить</button></div>';
  } else {
    html+='<div class="locked-notice">Чтобы комментировать, <a onclick="openAuthModal(\'login\')">войдите</a> или <a onclick="openAuthModal(\'register\')">зарегистрируйтесь</a>.</div>';
  }
  wrap.innerHTML=html;
}

let _commentsLoadId = 0;
let _commentsRealtimeBusy = false;
async function loadCommentsForChapter(key, bookId, chapId){
  // Отписываемся от предыдущего канала
  if(_commentsChannel){
    try{sb.removeChannel(_commentsChannel);}catch(_){}
    _commentsChannel=null;
  }
  _commentsRealtimeBusy = false;
  if(!_cache['comments']) _cache['comments']={};
  // Защита от гонки: если функция вызвана повторно до завершения запроса
  const myLoadId = ++_commentsLoadId;
  const {data} = await sb.from('comments').select('*').eq('chapter_key',key).order('created_at');
  if(myLoadId !== _commentsLoadId||!isCurrentCommentChapter(bookId,chapId)) return; // устаревший вызов — выходим
  _cache['comments'][key] = data||[];
  renderComments(bookId, chapId);
  // Realtime — уникальное имя канала с timestamp чтобы избежать AbortError
  try{
    _commentsChannel = sb.channel('comments-'+key+'-'+Date.now())
      .on('postgres_changes',{event:'*',schema:'public',table:'comments',filter:'chapter_key=eq.'+key},
        async ()=>{
          if(_commentsRealtimeBusy) return;
          _commentsRealtimeBusy = true;
          try{
            const {data:fresh}=await sb.from('comments').select('*').eq('chapter_key',key).order('created_at');
            if(myLoadId!==_commentsLoadId||!isCurrentCommentChapter(bookId,chapId))return;
            _cache['comments'][key]=fresh||[];
            renderComments(bookId,chapId);
          }finally{
            setTimeout(()=>{ _commentsRealtimeBusy=false; }, 800);
          }
        }
      ).subscribe();
  }catch(e){ console.warn('comments channel error:', e); }
}
function startReply(key,comId,encNick,encText,uid){
  _replyTo={id:comId,uid:uid||null,nickname:decodeURIComponent(encNick),text:decodeURIComponent(encText)};
  const ind=document.getElementById('reply-indicator');
  const nm=document.getElementById('reply-to-name');
  if(ind){ind.style.display='';}
  if(nm) nm.textContent=_replyTo.nickname;
  var _ci=document.getElementById('comment-input'); if(_ci) _ci.focus();
  var _cfw=document.getElementById('comment-form-wrap'); if(_cfw) try{_cfw.scrollIntoView({behavior:'smooth'});}catch(_){}
}
function cancelReply(){
  _replyTo=null;
  const ind=document.getElementById('reply-indicator');
  if(ind) ind.style.display='none';
}
async function postComment(key){
  const inp=document.getElementById('comment-input');
  const text=(inp?inp.value:'').trim();
  if(!text||!currentUser){console.warn('postComment: no text or no user');return;}
  const btn=document.querySelector('#comment-form-wrap .btn-plain.filled');
  if(btn) btn.disabled=true;
  const savedText=inp?inp.value:'';
  if(inp)inp.value='';
  const savedReply=_replyTo;
  cancelReply();
  const sep=key.indexOf('_'),bid=key.slice(0,sep),chid=key.slice(sep+1);
  try{
    const newComment={
      id: crypto.randomUUID ? crypto.randomUUID() : 'c'+Date.now()+'-'+Math.random().toString(36).slice(2,10),
      chapter_key:key,
      book_id:bid,
      chapter_id:chid,
      uid:currentUser.uid,
      nickname:currentUser.nickname||currentUser.email,
      avatar:currentUser.avatar||null,
      is_admin:currentUser.role==='admin',
      reply_to_nickname:savedReply?savedReply.nickname:null,
      reply_to_text:savedReply?savedReply.text:null,
      reply_to_uid:(savedReply&&savedReply.uid&&savedReply.uid!==currentUser.uid)?savedReply.uid:null,
      text,
      date:moscowDateLabel()
    };
    // Do not write reader identities or comment content to the browser console.
    const {data:inserted, error:insErr}=await sb.from('comments').insert(newComment).select();
    if(insErr){
      console.error('postComment INSERT error:', insErr.message, insErr.code, insErr.details, insErr.hint);
      _alert('Ошибка отправки комментария: '+insErr.message);
      if(inp)inp.value=savedText;
      _replyTo=savedReply;
      return;
    }
    if(currentUser?.uid!==newComment.uid)return;
    if(!_cache['comments'])_cache['comments']={};
    const {data:fresh, error:selErr}=await sb.from('comments').select('*').eq('chapter_key',key).order('created_at');
    if(selErr) console.error('postComment SELECT error:', selErr.message);
    _cache['comments'][key]=fresh||[];
    renderComments(bid, chid);
  }catch(e){
    console.error('postComment exception:', e);
    _alert('Ошибка: '+e.message);
    if(inp)inp.value=savedText;
  }finally{
    if(btn) btn.disabled=false;
  }
}
async function deleteComment(key,cid){
  const sep=key.indexOf('_'),bid=key.slice(0,sep),chid=key.slice(sep+1);
  const {data:deleted,error}=await sb.from('comments').delete().eq('id',cid).select('id');
  if(error||!deleted?.length){_alert('Комментарий не удалён: '+(error?.message||'нет подтверждения сервера'));return;}
  if(!_cache['comments'])_cache['comments']={};
  const {data:fresh}=await sb.from('comments').select('*').eq('chapter_key',key).order('created_at');
  _cache['comments'][key]=fresh||[];
  renderComments(bid, chid);
}

// ═══ СОХРАНЁННОЕ ══════════════════════════════
function isSavedBook(id){ return !!currentUser&&normalizeSaved(getData('saved_'+currentUser.uid,[])).some(x=>String(x.id)===String(id)); }
let _savedSaving=false;
async function toggleSave(id){
  if(!currentUser){openAuthModal('login');return;}
  if(_savedSaving)return;_savedSaving=true;
  const uid=currentUser.uid,key='saved_'+uid,old=normalizeSaved(getData(key,[]));
  const saved=old.filter(x=>String(x.id)!==String(id));
  if(saved.length===old.length){const b=getData('books',[]).find(x=>String(x.id)===String(id));if(b)saved.push({id:b.id,title:b.title,author:b.author,badge:b.badge});}
  try{
    const {data,error}=await sb.from('users').update({saved}).eq('id',uid).select('saved').single();
    if(error||!data)throw new Error(error?.message||'Сервер не подтвердил сохранение');
    if(currentUser?.uid!==uid)return;
    _cache[key]=normalizeSaved(data.saved);renderSaved();
    const modal=document.getElementById('book-modal');
    if(modal?.classList.contains('active'))openBookModal(id);
  }catch(e){_alert('Не удалось сохранить произведение: '+e.message);}finally{_savedSaving=false;}
}
function renderSaved(){
  const cont=document.getElementById('saved-content');
  if(!currentUser){
    cont.innerHTML='<div class="locked-notice"><a onclick="openAuthModal(\'login\')" style="color:var(--red);cursor:pointer;text-decoration:underline">Войдите</a> или <a onclick="openAuthModal(\'register\')" style="color:var(--red);cursor:pointer;text-decoration:underline">зарегистрируйтесь</a>, чтобы сохранять произведения.</div>';
    return;
  }
  const saved=normalizeSaved(getData('saved_'+currentUser.uid,[])).map(b=>getData('books',[]).find(x=>String(x.id)===String(b.id))||b);
  if(!saved.length){cont.innerHTML='<p style="color:var(--muted)">Вы ещё ничего не сохранили.</p>';return;}
  cont.innerHTML='<div class="saved-grid">'+saved.map(b=>{
    const prog=bookProgress(b.id);
    const id=Number(b.id);if(!Number.isSafeInteger(id)||id<=0)return '';
    return '<div class="saved-card">'+
      '<button class="saved-remove" onclick="toggleSave('+id+')" title="Убрать">✕</button>'+
      '<div class="work-badge" style="margin-bottom:8px">'+esc(b.badge||'')+'</div>'+
      '<div class="work-title" style="margin-bottom:4px">'+esc(b.title)+'</div>'+
      '<div class="work-author" style="margin-bottom:6px">'+esc(b.author||'')+'</div>'+translatorCredit(b,true)+
      (prog.total?'<div class="prog-bar" style="margin-bottom:4px"><div class="prog-fill" style="width:'+prog.pct+'%"></div></div><div class="prog-label" style="margin-bottom:8px">'+prog.done+'/'+prog.total+' гл.</div>':'')+
      '<button class="btn-plain" onclick="_navStack.length=0;openBookDetail('+id+')">Читать →</button></div>';
  }).join('')+'</div>';
}

// ═══ TEXT EDIT MODAL ══════════════════════════
function openEditText(section){
  if(!currentUser||currentUser.role!=='admin')return;
  let html='';
  if(section==='home') html=
    '<div class="section-tag">Редактировать главную</div>'+
    '<div class="form-group"><label>Цитата</label><input type="text" id="te-q" value="'+esc(getData('home_quote',''))+'"></div>'+
    '<div class="form-group"><label>Текст</label><textarea id="te-d" style="min-height:100px">'+esc(getData('home_desc',''))+'</textarea></div>'+
    '<button class="btn-plain filled" onclick="saveEditText(\'home\')">Сохранить</button><div id="te-msg" style="margin-top:12px"></div>';
  else html=
    '<div class="section-tag">Редактировать «О проекте»</div>'+
    '<div class="form-group"><label>Абзац 1</label><textarea id="te-p1" style="min-height:100px">'+esc(getData('about_p1',''))+'</textarea></div>'+
    '<div class="form-group"><label>Абзац 2</label><textarea id="te-p2" style="min-height:100px">'+esc(getData('about_p2',''))+'</textarea></div>'+
    '<div class="form-group"><label>Жанры (через запятую)</label><input type="text" id="te-g" maxlength="300" value="'+esc(getData('about_genres',DEFAULT_GENRES))+'" placeholder="Романтика, Уся, Дорама"></div>'+
    '<button class="btn-plain filled" onclick="saveEditText(\'about\')">Сохранить</button><div id="te-msg" style="margin-top:12px"></div>';
  document.getElementById('text-edit-content').innerHTML=html;
  document.getElementById('text-edit-modal').classList.add('active');
}
async function saveEditText(s){
  if(!currentUser||currentUser.role!=='admin')return;
  const updates=s==='home'?{home_quote:document.getElementById('te-q').value,home_desc:document.getElementById('te-d').value}:{about_p1:document.getElementById('te-p1').value,about_p2:document.getElementById('te-p2').value,about_genres:document.getElementById('te-g').value.trim()};
  const msgEl=document.getElementById('te-msg');
  const {data,error}=await sb.from('site_texts').upsert({id:1,...updates},{onConflict:'id'}).select('home_quote,home_desc,about_p1,about_p2,about_genres').single();
  if(error||!data){showMsg(msgEl,'Ошибка сохранения: '+(error?.message||'нет подтверждения сервера'),'error');return;}
  Object.assign(_cache,data);
  try{const sc=JSON.parse(localStorage.getItem('_siteCache')||'{}');Object.assign(sc,data,{copy_version:2});localStorage.setItem('_siteCache',JSON.stringify(sc));}catch(_){}
  applyTexts();showMsg(msgEl,'Сохранено!','success');
}
function closeTextEditModal(){ document.getElementById('text-edit-modal').classList.remove('active'); }
function openAddBlogPost(){initAdminPage('blog');}

// ═══ ADMIN ════════════════════════════════════
function showAdminBars(on){
  ['home-admin-bar','blog-admin-bar','about-admin-bar'].forEach(id=>{const e=document.getElementById(id);if(e)e.style.display=on?'':'none';});
}
let _testingConnection=false;
let _testingConnectionTimer=null;
function _resetTestConnection(testBtn){
  _testingConnection=false;
  if(_testingConnectionTimer){clearTimeout(_testingConnectionTimer);_testingConnectionTimer=null;}
  if(testBtn){testBtn.disabled=false; testBtn.textContent='🔌 Проверить подключение';}
}
async function testSupabaseConnection(){
  const msg=document.getElementById('admin-chapters-msg');
  if(!msg){_alert('Откройте вкладку "Главы" и попробуйте снова.');return;}
  if(_testingConnection){
    // Принудительный сброс — если завис прошлый раз
    const testBtnNow=document.getElementById('btn-test-connection');
    _resetTestConnection(testBtnNow);
    msg.innerHTML='<div style="font-size:0.88rem;line-height:1.9;padding:10px 14px;border:1px solid var(--divider);background:var(--form-bg)">⚠️ Предыдущая проверка была сброшена. Нажмите ещё раз.</div>';
    return;
  }
  _testingConnection=true;
  const testBtn=document.getElementById('btn-test-connection');
  if(testBtn){testBtn.disabled=true; testBtn.textContent='⏳ Проверка...';}
  msg.innerHTML='';
  const lines=[];
  function addLine(html){lines.push(html);msg.innerHTML='<div style="font-size:0.88rem;line-height:1.9;padding:10px 14px;border:1px solid var(--divider);background:var(--form-bg)">'+lines.join('<br>')+'</div>';}
  // Аварийный сброс через 15 секунд если что-то зависнет навсегда
  _testingConnectionTimer=setTimeout(()=>{
    addLine('❌ <b>Таймаут 15 сек!</b> Сеть не отвечает или запрос завис. Проверь интернет.');
    _resetTestConnection(testBtn);
  },15000);

  function withTimeout(promise, ms, label){
    return Promise.race([
      promise,
      new Promise((_,reject)=>setTimeout(()=>reject(new Error('Таймаут '+ms+'мс: '+label)),ms))
    ]);
  }

  addLine('🔍 Начинаем диагностику...');
  addLine('ℹ️ currentUser в памяти: <b>'+(currentUser?esc(currentUser.email)+' ('+currentUser.role+')':'не установлен')+'</b>');
  try{
    addLine('🔍 Шаг 1: Проверка сессии (макс. 8 сек)...');
    let session;
    try{
      // ensureSession уже имеет внутренний таймаут 7 сек
      session = await ensureSession();
    }catch(e){
      addLine('❌ <b>Шаг 1 ПРОВАЛИЛСЯ:</b> '+esc(e.message||String(e)));
      addLine('💡 Попробуй: выйти и войти заново, или обнови страницу.');
      return;
    }
    if(!session){
      if(!currentUser){
        addLine('❌ <b>Шаг 1:</b> Ты не авторизован! Войди в аккаунт сначала.');
      } else {
        addLine('❌ <b>Шаг 1:</b> Сессия Supabase недоступна. Выйди и войди заново.');
        addLine('💡 Возможно: истёк токен, Supabase временно недоступен, или проблема с сетью.');
      }
      return;
    }
    addLine('✓ Шаг 1 OK: Сессия активна (токен найден в storage)');
    addLine('✓ uid: <code>'+esc((currentUser&&currentUser.uid||'').slice(0,8))+'...</code>');

    addLine('🔍 Шаг 2: SELECT chapters...');
    const t1=Date.now();
    const {data:selData,error:cErr}=await sbSelect('chapters','select=id&limit=1');
    if(cErr){addLine('❌ <b>Шаг 2:</b> SELECT ошибка: <b>'+esc(cErr.message)+'</b> [code:'+esc(String(cErr.code||'none'))+']');}
    else{addLine('✓ Шаг 2 OK: SELECT работает ('+(Date.now()-t1)+'мс)');}

    addLine('🔍 Шаг 3: Проверка INSERT прав...');
    const t2=Date.now();
    const {data:insData,error:iErr}=await sbInsert('chapters',{book_id:999999,title:'__DIAG__',text:'__DIAG__',order:-1,date:'diag'});
    const ins=Array.isArray(insData)?insData[0]:insData;
    const ms2=Date.now()-t2;
    if(iErr){
      addLine('❌ <b>Шаг 3:</b> INSERT ошибка: <b>'+esc(iErr.message)+'</b> [code:'+esc(String(iErr.code||'none'))+'] ('+ms2+'мс)');
      if((iErr.code||'').includes('42501')||esc(iErr.message).includes('row-level')||esc(iErr.message).includes('policy')){
        addLine('⚠️ <b>RLS отклонила запись.</b> Проверьте права администратора и подтверждение двухфакторного входа. Не открывайте запись для всех пользователей.');
      } else if((iErr.code||'').includes('23503')||(iErr.code||'').includes('23502')){
        addLine('✓ <b>Шаг 3 фактически OK</b> (FK/NOT NULL ошибка — INSERT доходит до БД, RLS не блокирует).');
        addLine('✅ <b>Всё в порядке! Можно публиковать главы.</b>');
      } else {
        addLine('⚠️ Неизвестная ошибка INSERT. Открой F12 → Console для деталей.');
      }
    } else {
      addLine('✓ Шаг 3 OK: INSERT ('+ ms2+'мс). Удаляем тест...');
      try{
        if(ins&&ins.id) await sbDelete('chapters','id',ins.id);
        addLine('✓ Тестовая запись удалена.');
      }catch(e){
        addLine('⚠️ Удалить тест не удалось. Удали вручную (book_id=999999).');
      }
      addLine('✅ <b>Всё в порядке! Можно публиковать главы.</b>');
    }
  }catch(e){
    addLine('❌ Неожиданное исключение: <b>'+esc(e.message||String(e))+'</b>');
  }finally{
    _resetTestConnection(testBtn);
  }
}
async function initAdminPage(tab){
  if(!currentUser||currentUser.role!=='admin'){showPage('main');return;}
  const uid=currentUser.uid;
  let result;
  try{result=await authDeadline(sb.rpc('is_admin'));}
  catch(e){result={error:e};}
  if(!ownProfileSession(uid))return;
  if(result.error){showPage('profile');renderProfile();_alert('Не удалось проверить права администратора. Проверьте соединение и повторите открытие админки.');return;}
  if(result.data!==true){showPage('profile');renderProfile();_alert('Для управления сайтом требуется подтверждённая двухфакторная сессия.');return;}
  showPage('admin');
  populateAdminBookSelect(); renderAdminChapters(); renderAdminBooks();
  renderAdminBlogList(); renderAdminComments(); renderAdminUsers(); loadAdminTexts(); renderAdminTypos();
  if(tab)switchAdminTab(tab);
}
function switchAdminTab(tab){
  ['chapters','books','blog','texts','comments','users','typos','leak','revisions','sales','promos','translators'].forEach((t,i)=>{
    document.querySelectorAll('.admin-tab')[i]?.classList.toggle('active',t===tab);
  });
  document.querySelectorAll('.admin-pane').forEach(p=>p.classList.remove('active'));
  const pane=document.getElementById('admin-pane-'+tab); if(pane)pane.classList.add('active');
  if(tab==='users')renderAdminUsers();
  if(tab==='typos')renderAdminTypos();
  if(tab==='revisions')renderRevisionHistory(true);
  if(tab==='sales')renderSalesOverview();
  if(tab==='promos')renderPromos();
  if(tab==='translators')renderTranslatorAdmin();
}

// — Главы
function populateAdminBookSelect(forceBookId){
  const sel=document.getElementById('admin-chapter-book');
  const prev=forceBookId!=null?String(forceBookId):sel.value;
  sel.innerHTML=getData('books',[]).map(b=>'<option value="'+b.id+'">'+esc(b.title)+'</option>').join('');
  if(prev&&[...sel.options].some(o=>o.value===prev)) sel.value=prev;
  renderAdminChapters();
}
let _savingChapter=false,_editChapterRequest=0,_editChapterReady=true;
async function adminSaveChapter(){
  if(_savingChapter){return;}
  if(editingChapterId&&!_editChapterReady){_alert('Дождитесь успешной загрузки текста главы.');return;}
  const bookId=parseInt(document.getElementById('admin-chapter-book').value);
  if(!bookId||isNaN(bookId)){_alert('⚠ Сначала выберите произведение!');return;}
  const title=document.getElementById('admin-chapter-title').value.trim();
  const text=document.getElementById('admin-chapter-text').value.trim();
  const img=document.getElementById('admin-chapter-img').value.trim();
  const pubVal=document.getElementById('admin-chapter-publish').value;
  const msg=document.getElementById('admin-chapters-msg');
  let publish_at;try{publish_at=moscowInputToIso(pubVal);}catch(e){showMsg(msg,e.message,'error');return;}
  if(!title||!text){showMsg(msg,'Заполните название и текст.','error');return;}

  _savingChapter=true;
  const saveBtn=document.getElementById('btn-save-chapter');
  if(saveBtn){saveBtn.disabled=true;saveBtn.textContent='Сохранение...';}
  msg.innerHTML='<div class="msg success">⏳ Отправка в базу данных...</div>';

  try{
    // Гарантируем свежую сессию перед любым запросом
    const session = await ensureSession();
    if(!session){
      msg.innerHTML='<div class="msg error">❌ Сессия истекла или отсутствует. Выйди и войди заново.</div>';
      return;
    }

    if(editingChapterId){
      const patch={title,text,img:img||null,publish_at};
      if(publish_at)patch.date=moscowDateLabel(publish_at);
      const result=await sbUpdate('chapters',patch,'id',editingChapterId);
      const updated=Array.isArray(result.data)?result.data[0]:result.data;
      const error=result.error||(!updated?{message:'Изменения не сохранены. Проверьте права администратора.'}:null);
      if(!error){
        const chs=getData('chapters',[]);
        const i=chs.findIndex(c=>String(c.id)===String(editingChapterId));
        if(i!==-1){chs[i]=updated;_cache['chapters']=chs;}
        msg.innerHTML='<div class="msg success">✓ Глава обновлена!</div>';
        adminCancelEdit(); renderAdminChapters();
        if(currentBookId===bookId) renderChaptersList(bookId);
        setTimeout(()=>{if(msg&&msg.innerHTML.includes('обновлена'))msg.innerHTML='';},4000);
      } else {
        msg.innerHTML='<div class="msg error">❌ Ошибка UPDATE: '+esc(error.message)+' [code:'+esc(String(error.code||'none'))+']</div>';
      }
    } else {
      const moGen=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
      const now=publish_at?new Date(publish_at):new Date();
      const dateStr=moscowDateLabel(now);

      // Пробуем вставить. При конфликте — перечитываем maxOrder и пробуем снова.
      let inserted=null, error=null;
      for(let attempt=0;attempt<10;attempt++){
        const {data:ords,error:orderError}=await sbSelect('chapters','select=order&book_id=eq.'+bookId+'&order=order.desc.nullslast&limit=1');
        if(orderError||!Array.isArray(ords)){error=orderError||{message:'Не удалось определить номер главы'};break;}
        const maxOrder=Number(ords[0]?.order)||0;
        const tryOrder=maxOrder+1;
        const chapterId='ch'+bookId+'-'+Date.now()+'-'+Math.random().toString(36).slice(2,7);
        const newChap={id:chapterId,book_id:bookId,title,text,img:img||null,order:tryOrder,date:dateStr,publish_at};
        const res=await sbInsert('chapters',newChap);
        // sbInsert возвращает массив — берём первый элемент
        const rowData=Array.isArray(res.data)?res.data[0]:res.data;
        error=res.error;
        if(error&&(error.code==='23505'||String(error.code)==='409'||(error.message&&(error.message.includes('unique')||error.message.includes('duplicate'))))){
          console.warn('attempt '+attempt+': order '+tryOrder+' занят, перечитываем...');
          continue;
        }
        inserted=rowData;
        break;
      }

      if(!error && inserted){
        const chs=getData('chapters',[]);
        const deduped=chs.filter(c=>String(c.id)!==String(inserted.id));
        deduped.push(inserted); _cache['chapters']=deduped;
        try{const sc=JSON.parse(localStorage.getItem('_siteCache')||'{}');sc.chapters=deduped;localStorage.setItem('_siteCache',JSON.stringify(sc));}catch(_){}
        msg.innerHTML='<div class="msg success">'+(publish_at&&new Date(publish_at)>new Date()?'⏰ Глава запланирована на '+esc(fmtDateTime(publish_at)):'✓ Глава опубликована!')+'</div>';
        adminCancelEdit(); renderAdminChapters();
        if(currentBookId===bookId) renderChaptersList(bookId);
        setTimeout(()=>{if(msg&&msg.innerHTML.includes('опубликована'))msg.innerHTML='';},4000);
      } else {
        const errCode=error?esc(String(error.code||'none')):'—';
        const errMsg=error?esc(error.message):'сервер не вернул данные';
        let hint='';
        if(error&&((error.code||'').includes('42501')||errMsg.includes('row-level')||errMsg.includes('policy'))){
          hint='<br>Проверьте права администратора и подтверждение двухфакторного входа.';
        }
        msg.innerHTML='<div class="msg error">❌ Ошибка INSERT: '+errMsg+' [code:'+errCode+']'+hint+'</div>';
      }
    }
  }catch(e){
    console.error('adminSaveChapter exception:', e);
    msg.innerHTML='<div class="msg error">❌ Исключение: '+esc(e.message||String(e))+'</div>';
  }finally{
    _savingChapter=false;
    if(saveBtn){saveBtn.disabled=false;saveBtn.textContent='Сохранить главу';}
  }
}
async function adminEditChapterFromReader(bookId,chapIdx){
  const chapters=getChapters(bookId);
  const ch=chapters[chapIdx]; if(!ch)return;
  showPage('admin');
  populateAdminBookSelect(bookId);
  renderAdminBooks(); renderAdminBlogList(); renderAdminComments(); renderAdminUsers(); loadAdminTexts();
  switchAdminTab('chapters');
  document.getElementById('admin-chapter-title').value=ch.title;
  document.getElementById('admin-chapter-img').value='';
  document.getElementById('admin-chapter-publish').value=toLocalInput(ch.publish_at);
  editingChapterId=ch.id;
  document.getElementById('btn-cancel-edit').style.display='';
  document.getElementById('editing-label').textContent='Редактирование: «'+ch.title+'»';
  // Загружаем текст отдельно — в кэше его нет
  await loadChapterForEditor(ch.id);
}
async function adminEditChapter(bookId,chapId){
  const ch=getChapters(bookId).find(c=>c.id===chapId); if(!ch)return;
  const sel=document.getElementById('admin-chapter-book');
  sel.value=String(bookId);
  renderAdminChapters();
  document.getElementById('admin-chapter-title').value=ch.title;
  document.getElementById('admin-chapter-img').value='';
  document.getElementById('admin-chapter-publish').value=toLocalInput(ch.publish_at);
  editingChapterId=chapId;
  document.getElementById('btn-cancel-edit').style.display='';
  document.getElementById('editing-label').textContent='Редактирование: «'+ch.title+'»';
  // Загружаем текст отдельно — в кэше его нет
  await loadChapterForEditor(chapId);
  window.scrollTo(0,0);
}
async function loadChapterForEditor(id){
  const request=++_editChapterRequest,area=document.getElementById('admin-chapter-text'),btn=document.getElementById('btn-save-chapter');
  _editChapterReady=false;area.value='';area.placeholder='Загрузка текста…';area.readOnly=true;if(btn)btn.disabled=true;
  try{
    const r=await sb.rpc('get_chapter_text',{p_chapter_id:String(id)});
    if(request!==_editChapterRequest||String(editingChapterId)!==String(id))return;
    const d=Array.isArray(r.data)?r.data[0]:r.data;
    if(r.error||!d||d.text==='__NO_ACCESS__'||typeof d.text!=='string')throw new Error(r.error?.message||'Текст недоступен');
    area.value=d.text;document.getElementById('admin-chapter-img').value=d.img||'';area.readOnly=false;area.placeholder='';_editChapterReady=true;if(btn)btn.disabled=false;
  }catch(e){if(request!==_editChapterRequest)return;area.placeholder='Не удалось загрузить текст. Откройте главу заново.';showMsg(document.getElementById('admin-chapters-msg'),e.message,'error');}
}
function adminCancelEdit(){
  ++_editChapterRequest;_editChapterReady=true;
  const area=document.getElementById('admin-chapter-text');area.readOnly=false;area.placeholder='';
  const btn=document.getElementById('btn-save-chapter');if(btn&&!_savingChapter)btn.disabled=false;
  editingChapterId=null;
  ['admin-chapter-title','admin-chapter-text','admin-chapter-img','admin-chapter-publish'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('btn-cancel-edit').style.display='none';
  document.getElementById('editing-label').textContent='';
}

// DOCX IMPORT (not loaded for ordinary readers)
let _docxLibraryPromise=null;
function loadDocxLibrary(){
  if(window.mammoth)return Promise.resolve(window.mammoth);
  if(!_docxLibraryPromise)_docxLibraryPromise=window.loadSiteDependency('vendor/mammoth-1.6.0.js',()=>window.mammoth,12000).catch(e=>{_docxLibraryPromise=null;throw e;});
  return _docxLibraryPromise;
}
let _docxParsed=[],_docxBatch=null,_docxBusy=false,_docxPreviewSeq=0;
function previewDocxImport(e){
  if(_docxBusy)return;
  const file=e.target.files[0]; if(!file)return;
  const seq=++_docxPreviewSeq;
  _docxParsed=[];_docxBatch=null;
  renderDocxPreview();
  const filename=document.getElementById('docx-filename');
  filename.textContent=file.name+' — обработка…';
  document.getElementById('docx-import-msg').textContent='';
  const fail=err=>{if(seq===_docxPreviewSeq){filename.textContent='Ошибка: '+(err?.message||'Не удалось прочитать файл.');e.target.value='';}};
  const reader=new FileReader();
  reader.onerror=()=>fail(reader.error);
  reader.onabort=()=>fail(new Error('Чтение файла прервано.'));
  reader.onload=ev=>{
    if(seq!==_docxPreviewSeq)return;
    loadDocxLibrary().then(lib=>lib.convertToHtml({arrayBuffer:ev.target.result})).then(result=>{
      if(seq!==_docxPreviewSeq)return;
      const htmlDoc=result.value;
      // Template contents are inert; only plain text is extracted.
      const tmp=document.createElement('template');
      tmp.innerHTML=htmlDoc;
      const nodes=[...tmp.content.childNodes];
      const parsed=[];
      let current=null;
      nodes.forEach(node=>{
        const tag=(node.tagName||'').toLowerCase();
        if(tag==='h1'||tag==='h2'||tag==='h3'){
          if(current&&current.text.trim())parsed.push(current);
          current={title:node.textContent.trim(),text:''};
        } else if(current){
          const clone=node.cloneNode(true);
          clone.querySelectorAll&&clone.querySelectorAll('br').forEach(br=>br.replaceWith('\n'));
          const t=clone.textContent.trim();
          if(t) current.text+=(current.text?'\n\n':'')+t;
        }
      });
      if(current&&current.text.trim())parsed.push(current);
      _docxParsed=parsed;
      filename.textContent=file.name+(parsed.length?'':' — заголовки глав не найдены');
      if(!parsed.length)e.target.value='';
      renderDocxPreview();
    }).catch(fail);
  };
  try{reader.readAsArrayBuffer(file);}catch(err){fail(err);}
}
function renderDocxPreview(){
  const wrap=document.getElementById('docx-preview-wrap');
  const preview=document.getElementById('docx-chapters-preview');
  if(!_docxParsed.length){
    preview.innerHTML='<p style="color:var(--muted)">Заголовков не найдено.</p>';
  } else {
    preview.innerHTML=_docxParsed.map((ch,i)=>
      '<div style="padding:10px 0;border-bottom:1px solid var(--divider)">'+
      '<div style="font-weight:bold;color:var(--red);margin-bottom:4px">Глава '+(i+1)+': '+esc(ch.title)+'</div>'+
      '<div style="color:var(--muted);font-size:0.82rem;white-space:pre-wrap;max-height:80px;overflow:hidden">'+esc(ch.text.slice(0,200))+(ch.text.length>200?'…':'')+'</div>'+
      '</div>').join('');
  }
  wrap.style.display=_docxParsed.length?'':'none';
}
async function importDocxChapters(){
  if(_docxBusy||!_docxParsed.length)return;
  const bookId=Number(document.getElementById('admin-chapter-book').value),msg=document.getElementById('docx-import-msg'),uid=currentUser?.uid;
  if(!Number.isSafeInteger(bookId)||bookId<=0){showMsg(msg,'Сначала выберите произведение.','error');return;}
  if(!uid||currentUser.role!=='admin')return;
  _docxBusy=true;
  const fileInput=document.getElementById('docx-import-input');
  fileInput.disabled=true;
  const parsed=_docxParsed;
  try{
    if(!_docxBatch||_docxBatch.parsed!==parsed||_docxBatch.bookId!==bookId||_docxBatch.uid!==uid){
      const res=await sbSelect('chapters','select=order&book_id=eq.'+bookId+'&order=order.desc.nullslast&limit=1');
      if(res.error||!Array.isArray(res.data))throw new Error(res.error?.message||'Не удалось проверить нумерацию глав.');
      const maxOrder=Number(res.data[0]?.order)||0,date=moscowDateLabel(),batchId=dmUuid();
      _docxBatch={parsed,bookId,uid,rows:parsed.map((ch,k)=>({id:'ch'+bookId+'-'+batchId+'-'+k,book_id:bookId,title:ch.title,text:ch.text,img:null,order:maxOrder+k+1,date})),confirmed:new Set()};
    }
    const batch=_docxBatch,cols='id,book_id,title,order,date,publish_at,created_at';
    for(let i=0;i<batch.rows.length;i+=20){
      if(currentUser?.uid!==uid||_docxParsed!==parsed||Number(document.getElementById('admin-chapter-book').value)!==bookId)throw new Error('Импорт остановлен: изменился аккаунт, файл или произведение.');
      const chunk=batch.rows.slice(i,i+20).filter(x=>!batch.confirmed.has(x.id));
      if(!chunk.length)continue;
      showMsg(msg,'Загружено '+batch.confirmed.size+' из '+batch.rows.length+' глав…','');
      const write=await sbFetch('chapters?on_conflict=id&select='+cols,{method:'POST',body:JSON.stringify(chunk),headers:{Prefer:'resolution=ignore-duplicates,return=representation'}});
      // A response can be lost after the database commits. Verify the same IDs before retrying.
      const check=await sbSelect('chapters','select='+cols+'&id=in.('+chunk.map(x=>x.id).join(',')+')');
      if(currentUser?.uid!==uid)throw new Error('Аккаунт изменился.');
      if(check.error||!Array.isArray(check.data))throw new Error(check.error?.message||write.error?.message||'Не удалось подтвердить импорт.');
      const expected=new Map(chunk.map(x=>[x.id,x])),cache=new Map(getData('chapters',[]).map(x=>[String(x.id),x]));
      for(const row of check.data){
        const want=expected.get(row.id);
        if(!want||Number(row.book_id)!==bookId||Number(row.order)!==want.order||row.title!==want.title)throw new Error('Конфликт данных при импорте.');
        batch.confirmed.add(row.id);cache.set(String(row.id),row);
      }
      _cache.chapters=[...cache.values()];
      if(chunk.some(x=>!batch.confirmed.has(x.id)))throw new Error(write.error?.message||'Не все главы сохранены.');
    }
    showMsg(msg,'Импортировано '+batch.confirmed.size+' глав!','success');
    _docxBatch=null;_docxBusy=false;
    renderAdminChapters();if(currentBookId===bookId)renderChaptersList(bookId);cancelDocxImport();
  }catch(e){
    showMsg(msg,'Импорт не завершён: '+e.message+' Подтверждено глав: '+(_docxBatch?.confirmed.size||0)+'. Повторите импорт этого же файла в текущей форме.','error');
    renderAdminChapters();
  }finally{_docxBusy=false;fileInput.disabled=false;}
}
function cancelDocxImport(){
  if(_docxBusy)return;
  ++_docxPreviewSeq;
  _docxBatch=null;_docxParsed=[];
  document.getElementById('docx-preview-wrap').style.display='none';
  document.getElementById('docx-filename').textContent='';
  document.getElementById('docx-import-input').value='';
}
async function adminDeleteChapter(bookId,chapId){
  _confirmAsync('Удалить главу?', async ok => { if(!ok) return;
    const {data,error}=await sb.from('chapters').delete().eq('id',chapId).select('id');
    if(error||!data?.length){_alert('Глава не удалена: '+(error?.message||'сервер не подтвердил операцию'));return;}
    const chs=getData('chapters',[]); _cache['chapters']=chs.filter(c=>String(c.id)!==String(chapId));
    renderAdminChapters();
    if(currentBookId===bookId) renderChaptersList(bookId);
  });
}
function renderAdminChapters(){
  const sel=document.getElementById('admin-chapter-book');
  const bid=sel?parseInt(sel.value):NaN;
  if(!bid||isNaN(bid)){
    const list=document.getElementById('admin-chapters-list');
    if(list) list.innerHTML='<p style="color:var(--muted);margin-top:8px">Выберите произведение.</p>';
    return;
  }
  const chs=getChapters(bid);
  const list=document.getElementById('admin-chapters-list');
  list.innerHTML=chs.length?chs.map(ch=>
    '<div class="ch-row"><span class="ch-row-title">'+esc(ch.title)+(isScheduled(ch)?' <span style="color:var(--gold);font-size:0.8rem">⏰ '+esc(fmtDateTime(ch.publish_at))+'</span>':'')+'</span>'+
    '<span class="ch-row-date">'+esc(ch.date)+'</span>'+
    '<button class="btn-sm" onclick="adminEditChapter('+bid+',\''+jsq(ch.id)+'\')">✎ Ред.</button>'+
    '<button class="btn-sm danger" onclick="adminDeleteChapter('+bid+',\''+jsq(ch.id)+'\')">✕</button></div>').join('')
    :'<p style="color:var(--muted);margin-top:8px">Глав ещё нет.</p>';
}

// — Книги
async function adminSaveBook(){
  const f=id=>document.getElementById(id).value.trim();
  const badge=f('admin-book-badge'),title=f('admin-book-title'),author=f('admin-book-author'),translator=f('admin-book-translator')||null;
  const genre=f('admin-book-genre'),meta=f('admin-book-meta'),desc=f('admin-book-desc');
  const cover=f('admin-book-cover');
  const tags=f('admin-book-tags');
  const access_enabled=document.getElementById('admin-book-access-enabled').checked;
  const rawPrice=f('admin-book-price'),price=rawPrice===''?null:Number(rawPrice);
  const free_chapters=Number(f('admin-book-free-chapters')||'0');
  const access_code=f('admin-book-access-code');
  const msg=document.getElementById('admin-books-msg');
  if(!title){showMsg(msg,'Введите название.','error');return;}
  if(price!==null&&(!Number.isFinite(price)||price<=0||Math.abs(price*100-Math.round(price*100))>0.000001)){showMsg(msg,'Укажите положительную цену с точностью до копеек.','error');return;}
  if(!Number.isSafeInteger(free_chapters)||free_chapters<0||free_chapters>100000){showMsg(msg,'Укажите целое число бесплатных глав от 0 до 100000.','error');return;}
  if(access_enabled && !access_code && !editingBookId){showMsg(msg,'Введите код доступа или отключите замок.','error');return;}
  const codePatch = access_code ? {access_code} : (access_enabled ? {} : {access_code:null});
  const books=getData('books',[]);
  if(editingBookId){
    const {data,error}=await sbUpdate('books',{badge,title,author,translator,genre,meta,tags,desc,cover:cover||null,access_enabled,price,free_chapters,...codePatch},'id',editingBookId);
    const updated=Array.isArray(data)?data[0]:data;
    if(error||!updated){showMsg(msg,'Ошибка: '+(error?.message||'Изменения не сохранены. Проверьте права администратора и подтверждение входа.'),'error');return;}
    const i=books.findIndex(b=>String(b.id)===String(editingBookId));
    if(i!==-1)books[i]=updated;
    _cache['books']=books;
    try{const sc=JSON.parse(localStorage.getItem('_siteCache')||'{}');sc.books=books;localStorage.setItem('_siteCache',JSON.stringify(sc));}catch(_){}
    showMsg(msg,'Обновлено!','success');
  } else {
    // Генерируем следующий id — берём максимальный существующий + 1
    const maxId = books.reduce((mx,b)=>Math.max(mx,parseInt(b.id)||0),0);
    const newId = maxId + 1;
    const {data,error}=await sbFetch('books?select='+BOOK_COLS,{
      method:'POST',
      headers:{'Prefer':'return=representation'},
      body:JSON.stringify({id:newId,badge,title,author,translator,genre,meta,tags,desc,cover:cover||null,access_enabled,price,free_chapters,access_code:access_code||null})
    });
    const insertedBook=Array.isArray(data)?data[0]:data;
    if(!error && insertedBook){ books.push(insertedBook); showMsg(msg,'Добавлено!','success'); }
    else { showMsg(msg,'Ошибка: '+(error?error.message:'нет данных'),'error'); return; }
  }
  _cache['books']=books; adminCancelBookEdit(); renderAdminBooks(); renderWorksGrid();
}
function adminEditBookForm(id){
  const b=getData('books',[]).find(x=>String(x.id)===String(id)); if(!b)return;
  document.getElementById('admin-book-badge').value=b.badge||'';
  document.getElementById('admin-book-title').value=b.title||'';
  document.getElementById('admin-book-author').value=b.author||'';
  document.getElementById('admin-book-translator').value=b.translator||'';
  document.getElementById('admin-book-genre').value=b.genre||'';
  document.getElementById('admin-book-meta').value=b.meta||'';
  document.getElementById('admin-book-tags').value=typeof b.tags==='object'?(b.tags||[]).join(', '):(b.tags||'');
  document.getElementById('admin-book-desc').value=b.desc||'';
  document.getElementById('admin-book-cover').value=b.cover||'';
  document.getElementById('admin-book-access-enabled').checked=!!b.access_enabled;
  document.getElementById('admin-book-price').value=b.price||'';
  document.getElementById('admin-book-free-chapters').value=Number(b.free_chapters)||0;
  document.getElementById('admin-book-access-code').value='';
  document.getElementById('admin-book-access-code').placeholder=b.access_enabled?'Оставьте пустым, чтобы не менять':'Например: sword2024';
  editingBookId=id;
  document.getElementById('btn-cancel-book-edit').style.display='';
  document.getElementById('editing-book-label').textContent='Редактирование: «'+b.title+'»';
  initAdminPage('books');
}
function adminCancelBookEdit(){
  editingBookId=null;
  ['admin-book-badge','admin-book-title','admin-book-author','admin-book-translator','admin-book-genre','admin-book-meta','admin-book-tags','admin-book-desc','admin-book-cover','admin-book-access-code','admin-book-price']
    .forEach(id=>document.getElementById(id).value='');
  document.getElementById('admin-book-access-enabled').checked=false;
  document.getElementById('admin-book-free-chapters').value='0';
  document.getElementById('btn-cancel-book-edit').style.display='none';
  document.getElementById('editing-book-label').textContent='';
}
async function adminDeleteBook(id){
  _confirmAsync('Удалить?', async ok => { if(!ok) return;
    const {data,error}=await sb.from('books').delete().eq('id',id).select('id');
    if(error||!data?.length){_alert('Произведение не удалено: '+(error?.message||'сервер не подтвердил операцию'));return;}
    _cache['books']=getData('books',[]).filter(b=>String(b.id)!==String(id));
    renderAdminBooks(); renderWorksGrid();
  });
}
function renderAdminBooks(){
  document.getElementById('admin-books-list').innerHTML=getData('books',[]).map(b=>
    '<li><span style="flex:1">'+(b.access_enabled?'🔒 ':'')+esc(b.title)+' <span style="color:var(--muted);font-size:0.8rem">· '+esc(b.author||'')+(b.access_enabled&&freePreviewCount(b.id)?' · Бесплатно: '+freePreviewCount(b.id)+' гл.':'')+'</span></span>'+
    '<div style="display:flex;gap:6px">'+
    '<button class="btn-sm" onclick="adminEditBookForm('+b.id+')">✎</button>'+
    '<button class="btn-sm danger" onclick="adminDeleteBook('+b.id+')">✕</button></div></li>').join('');
}

// — Блог
async function adminSaveBlogPost(){
  const day=document.getElementById('admin-blog-day').value.trim();
  const month=document.getElementById('admin-blog-month').value.trim();
  const title=document.getElementById('admin-blog-title').value.trim();
  const text=document.getElementById('admin-blog-text').value.trim();
  const msg=document.getElementById('admin-blog-msg');
  if(!title||!text){showMsg(msg,'Заполните заголовок и текст.','error');return;}
  const posts=getData('blog_posts',[]);
  if(editingBlogId){
    const {data,error}=await sb.from('blog_posts').update({day,month,title,text}).eq('id',editingBlogId).select().single();
    if(error||!data){showMsg(msg,'Ошибка: '+(error?.message||'сервер не подтвердил сохранение'),'error');return;}
    const i=posts.findIndex(p=>p.id===editingBlogId);
    if(i!==-1)posts[i]=data;
    showMsg(msg,'Обновлено!','success');
  } else {
    const newId='b'+Date.now();
    const {data,error}=await sb.from('blog_posts').insert({id:newId,day,month,title,text}).select().single();
    if(error||!data){showMsg(msg,'Ошибка: '+(error?.message||'сервер не подтвердил сохранение'),'error');return;}
    posts.unshift(data);
    showMsg(msg,'Добавлено!','success');
  }
  _cache['blog_posts']=posts; adminCancelBlogEdit(); renderAdminBlogList(); renderBlogPosts();
}
function adminEditBlogForm(id){
  const p=getData('blog_posts',[]).find(x=>x.id===id); if(!p)return;
  document.getElementById('admin-blog-day').value=p.day;
  document.getElementById('admin-blog-month').value=p.month;
  document.getElementById('admin-blog-title').value=p.title;
  document.getElementById('admin-blog-text').value=p.text;
  editingBlogId=id;
  document.getElementById('btn-cancel-blog-edit').style.display='';
  document.getElementById('editing-blog-label').textContent='Редактирование: «'+p.title+'»';
  initAdminPage('blog');
}
function adminCancelBlogEdit(){
  editingBlogId=null;
  ['admin-blog-day','admin-blog-month','admin-blog-title','admin-blog-text'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('btn-cancel-blog-edit').style.display='none';
  document.getElementById('editing-blog-label').textContent='';
}
async function adminDeleteBlog(id){
  _confirmAsync('Удалить?', async ok => { if(!ok) return;
    const {data,error}=await sb.from('blog_posts').delete().eq('id',id).select('id');
    if(error||!data?.length){_alert('Запись не удалена: '+(error?.message||'сервер не подтвердил операцию'));return;}
    _cache['blog_posts']=getData('blog_posts',[]).filter(p=>String(p.id)!==String(id));
    renderAdminBlogList(); renderBlogPosts();
  });
}
function renderAdminBlogList(){
  document.getElementById('admin-blog-list').innerHTML=getData('blog_posts',[]).map(p=>
    '<div class="ch-row"><span class="ch-row-title">'+esc(p.day)+' '+esc(p.month)+' — '+esc(p.title)+'</span>'+
    '<button class="btn-sm" onclick="adminEditBlogForm(\''+jsq(p.id)+'\')">✎</button>'+
    '<button class="btn-sm danger" onclick="adminDeleteBlog(\''+jsq(p.id)+'\')">✕</button></div>').join('');
}
async function loadAdminTexts(){
  document.getElementById('admin-home-quote').value=siteText('home_quote');
  document.getElementById('admin-home-desc').value=siteText('home_desc');
  document.getElementById('admin-about-p1').value=siteText('about_p1');
  document.getElementById('admin-about-p2').value=siteText('about_p2');
}
async function adminSaveTexts(){
  const updates={
    home_quote:document.getElementById('admin-home-quote').value,
    home_desc:document.getElementById('admin-home-desc').value,
    about_p1:document.getElementById('admin-about-p1').value,
    about_p2:document.getElementById('admin-about-p2').value,
  };
  const {data,error} = await sb.from('site_texts').upsert({id:1,...updates},{onConflict:'id'}).select('home_quote,home_desc,about_p1,about_p2').single();
  const msgEl = document.getElementById('admin-texts-msg');
  if(error){
    console.error('adminSaveTexts error:', error);
    showMsg(msgEl,'Ошибка: '+error.message,'error');
    return;
  }
  if(!data){showMsg(msgEl,'Сервер не подтвердил сохранение.','error');return;}
  Object.assign(_cache,data);
  try{const saved=JSON.parse(localStorage.getItem('_siteCache')||'{}');Object.assign(saved,data,{copy_version:2});localStorage.setItem('_siteCache',JSON.stringify(saved));}catch(_){}
  applyTexts(); showMsg(msgEl,'Сохранено!','success');
}

// — Комментарии (Админ)
async function renderAdminComments(){
  const {data:allComs,error:comErr}=await sb.from('comments').select('*').order('created_at',{ascending:false});
  if(comErr){console.error('renderAdminComments:', comErr.message); }
  const list=document.getElementById('admin-comments-list');
  if(!allComs||!allComs.length){
    list.innerHTML=comErr
      ?'<p style="color:var(--red)">Ошибка загрузки: '+esc(comErr.message)+'</p>'
      :'<p style="color:var(--muted)">Комментариев нет.</p>';
    return;
  }
  let html='',newCount=0;
  allComs.forEach(c=>{
    const isNewC=!c.is_admin&&!c.seen_by_admin;
    if(isNewC) newCount++;
    const book=getData('books',[]).find(x=>String(x.id)===String(c.book_id));
    const chap=getData('chapters',[]).find(x=>x.id===c.chapter_id);
    const sourceTxt=(book?book.title:'Книга '+c.book_id)+(chap?' · '+chap.title:'');
    const replyHtml=c.reply_to_nickname?
      '<div style="font-size:0.78rem;color:var(--muted);border-left:2px solid var(--red);padding-left:8px;margin-bottom:4px">↩ '+esc(c.reply_to_nickname)+': '+esc((c.reply_to_text||'').slice(0,60))+'</div>':'';
    html+='<div class="comment-admin"'+(isNewC?' style="border-color:var(--red);background:rgba(139,26,26,0.06)"':'')+'>'+
      '<div style="flex:1">'+
      (isNewC?'<div class="notif-source">🔔 Новый</div>':'')+
      '<div class="notif-source">📖 '+esc(sourceTxt)+'</div>'+
      '<div style="font-size:0.88rem;margin:4px 0"><strong>'+esc(c.nickname)+'</strong>'+(c.is_admin?' <span style="color:var(--gold);font-size:0.75rem">[Админ]</span>':'')+' · '+esc(c.date)+'</div>'+
      replyHtml+'<div>'+esc(c.text)+'</div></div>'+
      '<button class="btn-sm danger" onclick="adminDelComment(\''+jsq(c.id)+'\')">✕</button></div>';
  });
  list.innerHTML=html;
  const tabEl=document.querySelectorAll('.admin-tab')[4];
  if(tabEl) tabEl.innerHTML='Комментарии'+(newCount?' <span class="admin-notif-dot"></span>':'')+' ('+allComs.length+')';
}
async function adminDelComment(cid){
  const {data,error}=await sb.from('comments').delete().eq('id',cid).select('id');
  if(error||!data?.length){_alert('Комментарий не удалён: '+(error?.message||'нет подтверждения сервера'));return;}
  renderAdminComments();
}

// — Пользователи
async function renderAdminUsers(){
  const {data:users,error:usrErr}=await sb.from('users').select('*');
  if(usrErr) console.error('renderAdminUsers:', usrErr);
  const list=document.getElementById('admin-users-list');
  const countEl=document.getElementById('admin-users-count');
  if(!users||!users.length){
    list.innerHTML=usrErr
      ?'<p style="color:var(--red)">Ошибка: '+esc(usrErr.message)+'. Нужны RLS политики для таблицы users.</p>'
      :'<p style="color:var(--muted)">Нет пользователей.</p>';
    if(countEl)countEl.textContent='';
    return;
  }
  const others=users.filter(u=>u.role!=='admin');
  if(countEl)countEl.textContent='— '+others.length+' чел.';
  const banned=others.filter(u=>u.banned).length;
  let html='<div style="font-size:0.82rem;color:var(--muted);margin-bottom:14px">Активных: '+(others.length-banned)+' · Заблокированных: '+banned+'</div>';
  others.forEach(u=>{
    html+='<div class="ch-row" style="'+(u.banned?'opacity:0.6':'')+'">' +
      '<div style="flex:1 1 160px;min-width:0"><div style="font-size:0.95rem;font-weight:500;overflow-wrap:anywhere">'+esc(u.nickname||'—')+'</div>'+
      '<div style="font-size:0.78rem;color:var(--muted);overflow-wrap:anywhere">'+esc(u.email||u.id)+'</div></div>'+
      '<div style="display:flex;gap:8px;align-items:center;flex-shrink:0;margin-left:auto">'+
      '<span style="font-size:0.75rem;padding:3px 10px;border:1px solid '+(u.banned?'var(--red)':'var(--success)')+';color:'+(u.banned?'var(--red)':'var(--success)')+'">'+
        (u.banned?'Заблокирован':'Активен')+'</span>'+
      '<button class="btn-sm '+(u.banned?'':'danger')+'" onclick="toggleBan(\''+jsq(u.id)+'\','+!!u.banned+')">'+
        (u.banned?'Разбанить':'Забанить')+'</button></div></div>';
  });
  list.innerHTML=html;
}
async function toggleBan(uid,isBanned){
  const {data,error}=await sb.from('users').update({banned:!isBanned}).eq('id',uid).select('banned').single();
  if(error||!data||data.banned!==!isBanned){_alert('Не удалось изменить блокировку: '+(error?.message||'нет подтверждения сервера'));return;}
  renderAdminUsers();
}

// ═══ ФОРУМ ══════════════════════════════════════
let _currentThreadId = null;
let _forumAttachFiles = { new: [], reply: [] };
let _forumChannel = null,_forumLoadId=0;

function unsubForumThreads(){}
function unsubForumPosts(){
  if(_forumChannel){ sb.removeChannel(_forumChannel); _forumChannel=null; }
}

async function renderForumThreads(){
  const list = document.getElementById('forum-threads-list');
  const btn = document.getElementById('forum-new-btn');
  if (!list) return;
  if (btn) btn.style.display = currentUser ? '' : 'none';

  const {data:threads, error:threadsErr} = await sb.from('forum_threads').select('*').order('last_at',{ascending:false});
  if(threadsErr) {
    console.error('❌ forum_threads load error:', threadsErr.message);
    list.innerHTML = '<p style="color:var(--muted)">Ошибка загрузки тем: '+esc(threadsErr.message)+'</p>';
    return;
  }
  if(!threads||!threads.length){
    list.innerHTML = '<p style="color:var(--muted)">Тем пока нет. Создайте первую!</p>';
    return;
  }
  list.innerHTML = '';
  threads.forEach(t => {
    const threadEl = document.createElement('div');
    threadEl.className = 'forum-thread';
    threadEl.onclick = () => openForumThread(t.id);
    const av = t.author_avatar?'<img src="'+safeImg(t.author_avatar)+'">':esc((t.author_name||'?')[0]);
    threadEl.innerHTML = '<div class="forum-thread-head">'+
      '<div class="forum-thread-avatar">'+av+'</div>'+
      '<div class="forum-thread-meta">'+
        '<div class="forum-thread-title">'+esc(t.title||'')+'</div>'+
        '<div class="forum-thread-sub"><span>'+esc(t.author_name||'')+'</span><span>'+esc(t.date||'')+'</span></div>'+
      '</div>'+
      '<div class="forum-thread-count">💬 '+(Math.max(0,Number(t.post_count)||0))+'</div>'+
    '</div>';
    list.appendChild(threadEl);
  });
}

function openForumThread(threadId){
  _currentThreadId = threadId;
  _forumAttachFiles.reply=[];
  document.getElementById('forum-thread-compose').replaceChildren();
  _navStack.push({ type: 'forum' });
  try{history.pushState({page:'forum-thread',threadId},'');}catch(_){}
  showPageRaw('forum-thread');
  loadForumThread(threadId);
}

async function loadForumThread(threadId){
  unsubForumPosts();
  const seq=++_forumLoadId;
  const active=()=>seq===_forumLoadId&&_currentThreadId===threadId&&document.getElementById('page-forum-thread').classList.contains('active');
  const header = document.getElementById('forum-thread-header');
  const postsEl = document.getElementById('forum-thread-posts');
  const composeEl = document.getElementById('forum-thread-compose');
  header.innerHTML = '<button class="btn-plain" onclick="goBack()" style="margin-bottom:16px">← К форуму</button><div id="forum-thread-title-display" style="font-family:\'Playfair Display\',serif;font-size:1.4rem;color:var(--ink);margin-bottom:20px"></div>';
  postsEl.innerHTML = '<p style="color:var(--muted)">Загрузка...</p>';

  const {data:t,error:threadError} = await sb.from('forum_threads').select('title').eq('id',threadId).maybeSingle();
  if(!active())return;
  if(threadError||!t){postsEl.textContent='Не удалось открыть тему.';composeEl.replaceChildren();return;}
  const titleEl = document.getElementById('forum-thread-title-display');
  if(titleEl && t) titleEl.textContent = t.title||'';

  async function loadPosts(){
    const {data:posts, error:postsErr} = await sb.from('forum_posts').select('*').eq('thread_id',threadId).order('created_at');
    if(!active())return;
    if(postsErr){postsEl.textContent='Ошибка загрузки сообщений. Обновите тему.';return;}
    if(!posts||!posts.length){ postsEl.innerHTML='<p style="color:var(--muted)">Сообщений нет.</p>'; renderForumCompose(composeEl,threadId); return; }
    const isAdmin = currentUser && currentUser.role === 'admin';
    let html = '';
    posts.forEach(p => {
      const av = p.author_avatar ? '<img src="'+safeImg(p.author_avatar)+'">' : esc((p.author_name||'?')[0]);
      const canDel = isAdmin || (currentUser && currentUser.uid === p.author_uid);
      const media = Array.isArray(p.media)?p.media.filter(m=>m&&typeof m==='object'):[];
      let mediaHtml='';
      if(media.length) mediaHtml='<div class="forum-post-media">'+media.map(m=>m.type==='image'&&safeImg(m.url)?'<img src="'+safeImg(m.url)+'" style="max-width:100%;max-height:280px;object-fit:contain;border:1px solid var(--divider)">':'<span>📄 '+esc(m.name||'Файл')+'</span>').join('')+'</div>';
      html += '<div class="forum-post" id="fp-'+esc(p.id)+'">'+
        '<div class="forum-post-avatar">'+av+'</div>'+
        '<div class="forum-post-body">'+
          '<div class="forum-post-meta">'+
            '<span class="forum-post-author">'+esc(p.author_name)+'</span>'+
            (p.is_admin?'<span class="forum-post-admin-badge">Админ</span>':'')+
            '<span>'+esc(p.date)+'</span>'+
            (canDel?'<button class="forum-post-del" onclick="deleteForumPost(\''+jsq(p.id)+'\')">✕</button>':'')+
          '</div>'+
          '<div class="forum-post-text">'+esc(p.text)+'</div>'+
          mediaHtml+
        '</div></div>';
    });
    postsEl.innerHTML = html;
    if(!composeEl.querySelector('#forum-reply-inp'))renderForumCompose(composeEl,threadId);
  }
  await loadPosts();
  if(!active())return;
  // Realtime
  _forumChannel = sb.channel('forum-'+threadId)
    .on('postgres_changes',{event:'*',schema:'public',table:'forum_posts',filter:'thread_id=eq.'+threadId},
      ()=>loadPosts()).subscribe();
}

function renderForumCompose(el, threadId){
  if(!currentUser){ el.innerHTML='<div class="locked-notice">Чтобы писать, <a onclick="openAuthModal(\'login\')">войдите</a>.</div>'; return; }
  el.innerHTML='<div class="forum-compose">'+
    '<textarea id="forum-reply-inp" placeholder="Написать сообщение..."></textarea>'+
    '<div id="forum-reply-attach-preview" class="forum-attach-preview"></div>'+
    '<div class="forum-compose-actions">'+
      '<button class="btn-plain filled" onclick="submitForumPost(\''+jsq(threadId)+'\')">Отправить</button>'+
      '<label class="forum-attach-btn" style="cursor:pointer">📎 Прикрепить<input type="file" id="forum-reply-file-inp" multiple accept="image/*" style="display:none" onchange="forumPreviewAttach(\'reply\',event)"></label>'+
    '</div></div>';
}

function _renderForumAttachPreview(slot){
  const previewId=slot==='new'?'forum-new-attach-preview':'forum-reply-attach-preview';
  const wrap=document.getElementById(previewId); if(!wrap)return;
  wrap.innerHTML='';
  _forumAttachFiles[slot].forEach(function(f,i){
    const item=document.createElement('div'); item.className='forum-attach-item';
    if(f.type.startsWith('image/')){const img=document.createElement('img');img.src=URL.createObjectURL(f);item.appendChild(img);}
    else{item.innerHTML='<div style="padding:8px;font-size:0.78rem;color:var(--muted)">'+esc(f.name)+'</div>';}
    const rm=document.createElement('button'); rm.className='rm'; rm.textContent='✕';
    (function(idx){rm.onclick=function(){_forumAttachFiles[slot].splice(idx,1);_renderForumAttachPreview(slot);};})(i);
    item.appendChild(rm); wrap.appendChild(item);
  });
}
function forumPreviewAttach(slot, e){
  const files=[...e.target.files];
  _forumAttachFiles[slot]=(_forumAttachFiles[slot]||[]).concat(files);
  _renderForumAttachPreview(slot);
}
const MAX_FILE_MB=5;
// Конвертация файла в base64 dataURL
function _fileToB64(file){return new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file);});}
async function uploadForumFiles(slot){
  const files=(_forumAttachFiles[slot]||[]).slice();
  const uid=currentUser?.uid;if(!uid)throw new Error('Войдите в аккаунт');
  if(!files.length) return [];
  if(files.length>6)throw new Error('Можно прикрепить не более шести изображений.');
  const media=[];
  for(const f of files){
    if(f.size>MAX_FILE_MB*1024*1024)throw new Error('Файл «'+f.name+'» больше '+MAX_FILE_MB+' МБ.');
    if(!/^image\/(jpeg|png|webp|gif)$/.test(f.type))throw new Error('Поддерживаются JPEG, PNG, WebP и GIF.');
    try{
      let blob=f;
      if(f.type!=='image/gif'){blob=await compressImage(f,1200);}
      if(currentUser?.uid!==uid)throw new Error('Аккаунт изменился');
      // Пробуем Storage с таймаутом 8 секунд
      let uploaded=false;
      try{
        const ext=blob.type==='image/gif'?'gif':'jpg';
        const path='forum/'+uid+'/'+Date.now()+'-'+Math.random().toString(36).slice(2,7)+'.'+ext;
        const uploadPromise=sb.storage.from('forum').upload(path,blob,{upsert:false,contentType:blob.type||'image/jpeg'});
        const timeout=new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),8000));
        const {error:upErr}=await Promise.race([uploadPromise,timeout]);
        if(!upErr){
          const {data:urlData}=sb.storage.from('forum').getPublicUrl(path);
          media.push({url:urlData.publicUrl,type:f.type.startsWith('image/')?'image':'file',name:f.name});
          uploaded=true;
        }
      }catch(_){}
      // Fallback: base64 (всегда работает, любой размер до MAX_FILE_MB)
      if(!uploaded)throw new Error('Не удалось загрузить «'+f.name+'». Попробуйте позже.');
    }catch(e){throw e;}
  }
  return media;
}

function openNewThreadModal(){if(!currentUser){openAuthModal('login');return;}document.getElementById('forum-thread-modal').classList.add('active');}
function closeNewThreadModal(){
  document.getElementById('forum-thread-modal').classList.remove('active');
  document.getElementById('forum-thread-title-inp').value='';
  document.getElementById('forum-thread-text-inp').value='';
  _forumAttachFiles.new=[];
  const p=document.getElementById('forum-new-attach-preview'); if(p)p.innerHTML='';
}
async function submitNewThread(){
  const msg=document.getElementById('forum-new-thread-msg');
  if(!currentUser){closeNewThreadModal();openAuthModal('login');return;}
  const title=document.getElementById('forum-thread-title-inp').value.trim();
  const text=document.getElementById('forum-thread-text-inp').value.trim();
  if(!title||!text){showMsg(msg,'Заполните название и текст.','error');return;}
  const btn=document.querySelector('#forum-thread-modal .btn-plain.filled');
  if(btn){btn.disabled=true;btn.textContent='Создание...';}
  showMsg(msg,'','');
  try{
    const uid=currentUser.uid;
    const media=await uploadForumFiles('new');
    if(currentUser?.uid!==uid)throw new Error('Аккаунт изменился');
    const date=moscowDateLabel();
    const tid=crypto.randomUUID?crypto.randomUUID():'ft'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
    const pid=crypto.randomUUID?crypto.randomUUID():'fp'+Date.now()+'-'+Math.random().toString(36).slice(2,8);

    const {data:threadId,error}=await sb.rpc('create_forum_topic',{p_id:tid,p_post_id:pid,p_title:title,p_body:text,p_media:media});
    if(error||threadId!==tid){showMsg(msg,'Не удалось создать тему: '+(error?.message||'нет подтверждения сервера'),'error');return;}
    _forumAttachFiles.new=[];
    closeNewThreadModal();
    renderForumThreads();
    openForumThread(threadId);
  }catch(e){
    console.error('submitNewThread exception:',e);
    showMsg(msg,'❌ Исключение: '+e.message,'error');
  }finally{
    if(btn){btn.disabled=false;btn.textContent='Создать тему';}
  }
}

async function submitForumPost(threadId){
  if(!currentUser){openAuthModal('login');return;}
  const inp=document.getElementById('forum-reply-inp');
  const text=(inp?inp.value:'').trim();
  if(!text&&!(_forumAttachFiles.reply&&_forumAttachFiles.reply.length)) return;
  const btn=document.querySelector('#forum-thread-compose .btn-plain.filled');
  if(btn){btn.disabled=true;btn.textContent='Отправка...';}
  try{
    const uid=currentUser.uid;
    const media=await uploadForumFiles('reply');
    if(currentUser?.uid!==uid||_currentThreadId!==threadId)throw new Error('Диалог изменился');
    const date=moscowDateLabel();
    const pid=crypto.randomUUID?crypto.randomUUID():'fp'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
    const fullPost={id:pid,thread_id:threadId,text,media,author_uid:currentUser.uid,author_name:currentUser.nickname||currentUser.email,author_avatar:currentUser.avatar||null,is_admin:currentUser.role==='admin',date};
    const {error:ep1}=await sb.from('forum_posts').insert(fullPost);
    if(ep1){_alert('Ошибка: '+ep1.message);return;}
    _forumAttachFiles.reply=[];
    // Счётчик и время активности вычисляются триггером в базе.
    if(inp)inp.value='';
    const pr=document.getElementById('forum-reply-attach-preview');if(pr)pr.innerHTML='';
    if(_currentThreadId===threadId)await loadForumThread(threadId);
  }catch(e){
    console.error('submitForumPost exception:',e);
    _alert('Ошибка: '+e.message);
  }finally{
    if(btn){btn.disabled=false;btn.textContent='Отправить';}
  }
}

async function deleteForumPost(postId){
  _confirmAsync('Удалить сообщение?', async ok=>{
    if(!ok) return;
    const {data,error}=await sb.from('forum_posts').delete().eq('id',postId).select('id');
    if(error||!data?.length){_alert('Сообщение не удалено.');return;}
    if(_currentThreadId)loadForumThread(_currentThreadId);
  });
}

// ═══ MISC ══════════════════════════════════════
window.addEventListener('error', e => { console.warn('JS error:', e.message); });
window.addEventListener('unhandledrejection', e => { console.warn('Unhandled rejection:', e.reason); });

(function(){
  let _tx=0,_ty=0;
  document.addEventListener('touchstart',e=>{ if(e.touches.length!==1)return; _tx=e.touches[0].clientX; _ty=e.touches[0].clientY; },{passive:true});
  document.addEventListener('touchend',e=>{
    if(e.changedTouches.length!==1)return;
    const dx=e.changedTouches[0].clientX-_tx;
    const dy=e.changedTouches[0].clientY-_ty;
    if(Math.abs(dx)<60||Math.abs(dx)<Math.abs(dy))return;
    const chPage=document.getElementById('page-chapter');
    if(!chPage||!chPage.classList.contains('active'))return;
    const chs=getChapters(currentBookId);
    if(dx<0){ if(currentChapIdx<chs.length-1) openChapter(currentBookId,currentChapIdx+1); }
    else { if(currentChapIdx>0) openChapter(currentBookId,currentChapIdx-1); else goBack(); }
  },{passive:true});
})();
window.addEventListener('popstate',e=>{
  if(!_appReady) return;
  e.preventDefault();
  if(_navStack.length>0){ goBack(); } else if(e.state?.page==='saved'){showSection('saved');}else if(e.state?.page==='main'&&e.state.section){showSection(e.state.section);}else { showPageRaw('main'); }
});

(function(){
  const tg = window.Telegram && window.Telegram.WebApp;
  if(!tg) return;
  tg.ready();
  function updateTgBack(){ if(_navStack.length>0){ tg.BackButton.show(); } else { tg.BackButton.hide(); } }
  tg.BackButton.onClick(function(){ if(_navStack.length>0){ goBack(); } else { tg.BackButton.hide(); } updateTgBack(); });
  const _origShowPage=showPage, _origGoBack=goBack, _origShowPageRaw=showPageRaw;
  window.showPage=function(n){ _origShowPage(n); updateTgBack(); };
  window.goBack=function(){ _origGoBack(); updateTgBack(); };
  window.showPageRaw=function(n,options){ _origShowPageRaw(n,options); updateTgBack(); };
})();

onSiteDomReady(()=>{
  let saved='light';
  try{saved=localStorage.getItem('theme')||'light';}catch(_){}
  applyTheme(saved);
  window.addEventListener('scroll',()=>{ document.getElementById('btn-top').classList.toggle('show',window.scrollY>400); updateReadProgress(); saveReadPosThrottled(); },{passive:true});
  if(window.IntersectionObserver){
    const obs=new IntersectionObserver(en=>en.forEach(e=>{if(e.isIntersecting)e.target.classList.add('visible');}),{threshold:0.1});
    document.querySelectorAll('.fade-in').forEach(el=>obs.observe(el));
  } else { document.querySelectorAll('.fade-in').forEach(el=>el.classList.add('visible')); }
  setTimeout(()=>document.querySelectorAll('.fade-in').forEach(el=>el.classList.add('visible')),1500);
  try{history.scrollRestoration='manual';history.replaceState({page:'main'},'');}catch(_){}
  loadSiteData();
  renderNav();
  setTimeout(()=>{if(!currentUser&&_navAuthState==='loading'&&!_authRetryBusy)authFailure();},20000);
  renderForumThreads();
  setTimeout(()=>{ _appReady = true; }, 300);
  checkAuthAction();
  if(new URLSearchParams(location.search).get('shop_login')==='1'){if(!resumeShopLogin())openAuthModal('login');}
  checkPaymentReturn();
  const _doc=new URLSearchParams(location.search).get('doc');
  if(_doc==='privacy'||_doc==='terms') document.getElementById(_doc+'-modal').classList.add('active');
});

// ═══ СБРОС ПАРОЛЯ ══════════════════════════════
async function doResetPassword(){
  const pwd = document.getElementById('reset-new-password').value.trim();
  const msg = document.getElementById('reset-msg');
  if(pwd.length < 6){ msg.innerHTML='<span style="color:var(--red);font-size:0.88rem">Минимум 6 символов.</span>'; return; }

  // Используем токен сохранённый при PASSWORD_RECOVERY — без getSession()
  const token = _recoveryToken || sessionStorage.getItem('_sbRecoveryAt') || sessionStorage.getItem('_recoveryAt');
  if(!token){
    msg.innerHTML='<span style="color:var(--red);font-size:0.88rem">Ошибка: сессия не найдена. Запроси новую ссылку.</span>';
    return;
  }

  try{
    const res = await fetch(SUPABASE_URL+'/auth/v1/user', {
      method: 'PUT',
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': 'Bearer '+token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({password: pwd})
    });
    if(!res.ok){
      const e = await res.json().catch(()=>({message:res.statusText}));
      msg.textContent=/aal2/i.test(e.msg||e.message||'')?'Для смены пароля требуется подтверждение двухфакторного входа. Если приложение недоступно, обратитесь в поддержку.':('Не удалось изменить пароль. Запросите новую ссылку или повторите попытку.');
    } else {
      _recoveryToken = null;
      try{
        sessionStorage.removeItem('_sbRecoveryAt');
        sessionStorage.removeItem('_sbRecoveryRt');
        sessionStorage.removeItem('_sbRecoveryType');
        sessionStorage.removeItem('_recoveryAt');
      }catch(_){}
      msg.innerHTML='<span style="color:var(--success);font-size:0.88rem">Пароль изменён! Войдите.</span>';
      setTimeout(()=>{ document.getElementById('reset-password-modal').classList.remove('active'); openAuthModal('login'); }, 2000);
    }
  }catch(e){
    msg.innerHTML='<span style="color:var(--red);font-size:0.88rem">Ошибка: '+esc(e.message)+'</span>';
  }
}
function checkAuthAction(){
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  let savedType=null,savedAt=null;
  try{savedType=sessionStorage.getItem('_sbRecoveryType');savedAt=sessionStorage.getItem('_sbRecoveryAt');}catch(_){}

  if(mode === 'resetPassword' || savedType === 'recovery' || savedAt){
    if(savedAt) _recoveryToken = savedAt;
    document.getElementById('reset-password-modal').classList.add('active');
    try{history.replaceState({}, '', window.location.pathname);}catch(_){}
  }
}

// ═══ ПОИСК ═══════════════════════════════════════
let _searchTimer=null;
function doSearch(q){
  q=q.trim();
  const clear=document.getElementById('search-clear');
  const res=document.getElementById('search-results');
  if(clear) clear.style.display=q?'':'none';
  clearTimeout(_searchTimer);
  if(!q){ res.style.display='none'; return; }
  _searchTimer=setTimeout(()=>{
    const books=getData('books',[]);
    const posts=getData('blog_posts',[]);
    let items=[];
    books.forEach(b=>{
      if(b.title&&b.title.toLowerCase().includes(q.toLowerCase()))
        items.push({type:'book',icon:'📖',label:b.title,sub:b.author||'',action:'openBookModal('+b.id+')'});
      getChapters(b.id).forEach((ch,i)=>{
        if(ch.title&&ch.title.toLowerCase().includes(q.toLowerCase()))
          items.push({type:'chapter',icon:'📄',label:ch.title,sub:b.title,action:'openChapter('+b.id+','+i+')'});
      });
    });
    posts.forEach(p=>{
      if((p.title||'').toLowerCase().includes(q.toLowerCase())||(p.text||'').toLowerCase().includes(q.toLowerCase()))
        items.push({type:'blog',icon:'✍️',label:p.title||'Без названия',sub:'Блог',action:'showSection(\'blog\')'});
    });
    if(!items.length){
      res.innerHTML='<div style="padding:16px 20px;color:var(--muted);font-size:0.9rem">Ничего не найдено</div>';
    } else {
      res.innerHTML=items.slice(0,8).map(it=>
        '<div onclick="'+it.action+';clearSearch()" style="display:flex;align-items:center;gap:12px;padding:12px 20px;cursor:pointer;border-bottom:1px solid var(--divider);transition:background 0.2s" onmouseover="this.style.background=\'rgba(139,26,26,0.05)\'" onmouseout="this.style.background=\'\'">'+
        '<span style="font-size:1.2rem">'+it.icon+'</span>'+
        '<div><div style="font-size:0.95rem;color:var(--ink)">'+esc(it.label)+'</div><div style="font-size:0.78rem;color:var(--muted)">'+esc(it.sub)+'</div></div></div>'
      ).join('');
    }
    res.style.display='block';
  },200);
}
function clearSearch(){
  const inp=document.getElementById('search-input');
  const res=document.getElementById('search-results');
  const clear=document.getElementById('search-clear');
  if(inp)inp.value='';
  if(res)res.style.display='none';
  if(clear)clear.style.display='none';
}
document.addEventListener('click',e=>{
  if(!e.target.closest('#search-bar-wrap')) clearSearch();
});

// ═══ РЕАКЦИИ ═════════════════════════════════════
const REACTION_EMOJIS=['❤️','🔥','😭','😂','😮'];
let _reactChapterId=null;
let _reactionLoadId=0,_reactionBusy=false;
async function renderReactions(chapterId){
  _reactChapterId=String(chapterId);
  const seq=++_reactionLoadId;
  const wrap=document.getElementById('chapter-reactions');
  if(!wrap) return;
  wrap.innerHTML='<span style="font-size:0.8rem;color:var(--muted)">Загрузка реакций…</span>';
  const {data,error}=await sb.from('reactions').select('emoji,user_uid').eq('chapter_id',String(chapterId));
  if(seq!==_reactionLoadId||_reactChapterId!==String(chapterId)||!document.getElementById('page-chapter').classList.contains('active'))return;
  if(error){wrap.textContent='Не удалось загрузить реакции.';return;}
  const counts=Object.create(null);
  const mine=new Set();
  (data||[]).forEach(r=>{
    if(!REACTION_EMOJIS.includes(r.emoji))return;
    counts[r.emoji]=(counts[r.emoji]||0)+1;
    if(currentUser && String(r.user_uid)===String(currentUser.uid)) mine.add(r.emoji);
  });
  wrap.innerHTML='<span style="font-size:0.8rem;color:var(--muted);margin-right:4px">Реакция:</span>'+
    REACTION_EMOJIS.map(em=>{
      const cnt=counts[em]||0;
      const active=mine.has(em);
      return '<button onclick="toggleReaction(\''+em+'\')" style="border:1px solid '+(active?'var(--red)':'var(--divider)')+';background:'+(active?'rgba(139,26,26,0.08)':'transparent')+';border-radius:20px;padding:5px 12px;cursor:pointer;font-size:1rem;color:var(--ink);transition:all 0.2s">'+em+(cnt?' <span style="font-size:0.78rem;color:var(--muted)">'+cnt+'</span>':'')+'</button>';
    }).join('');
}
async function toggleReaction(emoji){
  if(!currentUser){openAuthModal('login');return;}
  const cid=_reactChapterId;if(!cid||_reactionBusy||!REACTION_EMOJIS.includes(emoji))return;
  const uid=String(currentUser.uid);_reactionBusy=true;
  try{
    const {data:existing,error}=await sb.from('reactions').select('id').eq('chapter_id',cid).eq('user_uid',uid).eq('emoji',emoji).maybeSingle();
    if(error)throw error;if(currentUser?.uid!==uid)return;
    const res=existing?await sb.from('reactions').delete().eq('id',existing.id):await sb.from('reactions').insert({chapter_id:cid,user_uid:uid,emoji});
    if(res.error)throw res.error;
    if(_reactChapterId===cid&&currentUser?.uid===uid)renderReactions(cid);
  }catch(e){_alert('Не удалось сохранить реакцию: '+e.message);}finally{_reactionBusy=false;}
}

// ═══ СТАТИСТИКА ══════════════════════════════════
async function openStatsModal(){
  if(!currentUser){openAuthModal('login');return;}
  document.getElementById('stats-modal').classList.add('active');
  const modal=document.getElementById('stats-body');
  modal.innerHTML='<div style="color:var(--muted);text-align:center;padding:24px">Загрузка…</div>';
  const books=getData('books',[]);
  let totalChaps=0,readChaps=0;
  const bookRows=books.map(b=>{
    const chs=getChapters(b.id);
    const prog=bookProgress(b.id);
    totalChaps+=chs.length; readChaps+=prog.read;
    const pct=chs.length?Math.round(prog.read/chs.length*100):0;
    return '<div style="margin-bottom:14px"><div style="display:flex;justify-content:space-between;font-size:0.88rem;margin-bottom:4px"><span>'+esc(b.title)+'</span><span style="color:var(--muted)">'+prog.read+'/'+chs.length+'</span></div>'+
      '<div style="height:6px;background:var(--divider);border-radius:3px"><div style="height:6px;background:var(--red);border-radius:3px;width:'+pct+'%"></div></div></div>';
  }).join('');
  modal.innerHTML=
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:24px">'+
    '<div style="background:var(--card-bg);border:1px solid var(--divider);padding:16px;text-align:center"><div style="font-size:2rem;font-weight:bold;color:var(--red)">'+readChaps+'</div><div style="font-size:0.78rem;color:var(--muted);text-transform:uppercase;letter-spacing:0.1em">Глав прочитано</div></div>'+
    '<div style="background:var(--card-bg);border:1px solid var(--divider);padding:16px;text-align:center"><div style="font-size:2rem;font-weight:bold;color:var(--red)">'+totalChaps+'</div><div style="font-size:0.78rem;color:var(--muted);text-transform:uppercase;letter-spacing:0.1em">Глав всего</div></div>'+
    '</div>'+
    '<div style="font-size:0.75rem;letter-spacing:0.2em;text-transform:uppercase;color:var(--gold);margin-bottom:12px">Прогресс по книгам</div>'+
    bookRows;
}

// ═══ УВЕДОМЛЕНИЯ ═════════════════════════════════
// Извлекаем timestamp из id вида "ch1-1774980154268-abc" или "ch10-1777237498136-yw8y3"
function getChapterTs(id) {
  const parts = (id||'').replace(/^ch/,'').split('-');
  // Формат: ch{bookId}-{timestamp}-{random}
  // parts[0] = bookId (1, 10, ...), parts[1] = timestamp (13 цифр)
  const candidate = parseInt(parts[1]||'0');
  return candidate > 1000000000000 ? candidate : parseInt(parts[0]||'0');
}
let _notifs=[];
// Парсим дату вида "26 апреля 2026 г." или "26 апреля 2026" в timestamp
function _parseDateRu(dateStr){
  if(!dateStr)return 0;
  const mo={'января':0,'февраля':1,'марта':2,'апреля':3,'мая':4,'июня':5,
    'июля':6,'августа':7,'сентября':8,'октября':9,'ноября':10,'декабря':11};
  const p=dateStr.trim().replace(' г.','').split(' ');
  if(p.length<3)return 0;
  if(mo[p[1]]===undefined)return 0;
  const d=Date.UTC(+p[2],mo[p[1]],+p[0])-10800000;
  return Number.isFinite(d)?d:0;
}
function chapterNotifTs(c){
  const created=c.created_at?Date.parse(c.created_at):NaN;
  const published=c.publish_at?Date.parse(c.publish_at):NaN;
  const precise=Math.max(Number.isFinite(created)?created:0,Number.isFinite(published)?published:0);
  return precise||_parseDateRu(c.date);
}
function chapterNotifSeen(uid){
  const key='notif_last_seen_exact_'+uid;
  const stored=localStorage.getItem(key);
  if(stored!==null&&Number.isFinite(Number(stored))&&Number(stored)>0)return Number(stored);
  // The old exact visit time is more reliable than its midnight-based chapter watermark.
  const legacy=Number(localStorage.getItem('notif_seen_'+uid));
  const seen=Number.isFinite(legacy)&&legacy>0?legacy:Date.now();
  localStorage.setItem(key,String(seen));
  return seen;
}
let _replyNotifs=[],_notifCount=0,_notifOwner=null,_notifSeq=0;
function renderNotifBadge(){
  const account=dmIdentity(),uid=currentUser?.uid||null;
  const chapters=uid&&uid===account&&_notifOwner===uid?_notifCount:0;
  const unread=dmUnreadCount(),total=chapters+unread;
  document.querySelectorAll('[data-notif-badge]').forEach(badge=>{
    badge.textContent=total>9?'9+':String(total);
    badge.style.display=total>0?'block':'none';
    badge.setAttribute('aria-label',total+' непрочитанных уведомлений');
  });
  const label=document.getElementById('notif-dm-label');
  if(label)label.textContent=unread>0?'Непрочитанных сообщений: '+unread:'Открыть личные сообщения';
}
function openMessagesFromNotifications(){
  document.getElementById('notif-modal').classList.remove('active');
  openPrivateChat();
}
function resetNotifIdentity(){
  ++_notifSeq;_notifCount=0;_notifOwner=null;_notifs=[];_replyNotifs=[];
  document.getElementById('notif-modal')?.classList.remove('active');
  const body=document.getElementById('notif-body');if(body)body.replaceChildren();
}
async function loadNotifs(){
  if(!currentUser)return;
  const uid=currentUser.uid,seq=++_notifSeq;
  let newCh=0,newRep=0;
  try{
    const allChaps=getData('chapters',[]).filter(c=>!isScheduled(c));
    const subs=getSubs();
    const books=getData('books',[]).filter(b=>!subs.length||subs.some(x=>String(x)===String(b.id)));
    const bookIds=new Set(books.map(b=>String(b.id)));
    const eligible=allChaps.filter(c=>bookIds.has(String(c.book_id)));
    eligible.sort((a,b)=>chapterNotifTs(b)-chapterNotifTs(a)||(b.order||0)-(a.order||0)||String(a.id).localeCompare(String(b.id)));
    _notifs=eligible.slice(0,20);
    const lastSeen=chapterNotifSeen(uid);
    newCh=eligible.filter(c=>chapterNotifTs(c)>lastSeen).length;
  }catch(e){ console.warn('loadNotifs chapters:', e); }
  try{
    const {data:reps,error}=await sb.from('comments').select('id,nickname,text,book_id,chapter_id,created_at,reply_to_text')
      .eq('reply_to_uid',uid).order('created_at',{ascending:false}).limit(20);
    if(currentUser?.uid!==uid||dmIdentity()!==uid||seq!==_notifSeq)return;
    if(!error){
      _replyNotifs=reps||[];
      const repSeenKey='notif_rep_seen_'+uid;
      if(!localStorage.getItem(repSeenKey)) localStorage.setItem(repSeenKey, Date.now());
      const repSeen=parseInt(localStorage.getItem(repSeenKey)||'0');
      newRep=_replyNotifs.filter(c=>new Date(c.created_at).getTime()>repSeen).length;
    }
  }catch(e){ console.warn('loadNotifs replies:', e); }
  if(currentUser?.uid!==uid||dmIdentity()!==uid||seq!==_notifSeq)return;
  _notifOwner=uid;_notifCount=newCh+newRep;renderNotifBadge();
}
async function openNotifModal(){
  closeBurger();
  const modal=document.getElementById('notif-modal');
  modal.classList.add('active');
  renderNotifBadge();
  const body=document.getElementById('notif-body'),account=dmIdentity();
  if(!currentUser||currentUser.uid!==account){
    body.innerHTML='<p style="color:var(--muted);margin-top:16px">Войдите в аккаунт, чтобы получать уведомления о главах и ответах на комментарии.</p>';
    dmUpdateBadge();
    return;
  }
  body.innerHTML='<div style="color:var(--muted);padding:16px;text-align:center">Загрузка…</div>';
  const uid=currentUser.uid;
  await Promise.all([loadNotifs(),dmUpdateBadge()]);
  if(currentUser?.uid!==uid||dmIdentity()!==uid||!modal.classList.contains('active'))return;
  const maxDateTs=_notifs.reduce((mx,c)=>Math.max(mx,chapterNotifTs(c)),0);
  try{
    // Do not advance to the current wall-clock time when the catalog is cached or incomplete.
    const seen=chapterNotifSeen(uid);
    if(maxDateTs>seen)localStorage.setItem('notif_last_seen_exact_'+uid,String(maxDateTs));
    localStorage.setItem('notif_rep_seen_'+uid, Date.now());
  }catch(_){}
  _notifOwner=uid;_notifCount=0;renderNotifBadge();
  const books=getData('books',[]);
  const close="document.getElementById('notif-modal').classList.remove('active');";
  let html='';
  if(_replyNotifs.length){
    html+='<div class="section-tag" style="margin-bottom:4px">Ответы вам</div>';
    html+=_replyNotifs.slice(0,10).map(c=>{
      const b=books.find(bk=>String(bk.id)===String(c.book_id))||{};
      return '<div style="display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--divider);cursor:pointer" onclick="'+close+'openChapterById('+Number(c.book_id)+',\''+jsq(c.chapter_id)+'\')">'+
        '<span style="font-size:1.4rem">💬</span>'+
        '<div style="flex:1;min-width:0"><div style="font-size:0.9rem;color:var(--ink)"><b>'+esc(c.nickname||'')+'</b>: '+esc((c.text||'').slice(0,90))+'</div>'+
        '<div style="font-size:0.78rem;color:var(--muted)">'+esc(b.title||'')+'</div></div>'+
        '<span style="font-size:0.75rem;color:var(--red);flex-shrink:0">→</span></div>';
    }).join('');
    html+='<div class="section-tag" style="margin:20px 0 4px">Новые главы</div>';
  }
  if(!getSubs().length) html+='<div style="font-size:0.82rem;color:var(--muted);margin-bottom:10px">Показаны все книги. Нажмите «🔔 Подписаться» на странице книги, чтобы видеть только нужные.</div>';
  if(!_notifs.length && !_replyNotifs.length){ body.innerHTML='<div style="color:var(--muted);padding:16px;text-align:center">Нет обновлений глав и комментариев</div>'; return; }
  html+=_notifs.map(c=>{
    const b=books.find(bk=>String(bk.id)===String(c.book_id))||{};
    return '<div style="display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--divider);cursor:pointer" onclick="'+close+'openChapterById('+Number(c.book_id)+',\''+jsq(c.id)+'\')">'+
      '<span style="font-size:1.4rem">📖</span>'+
      '<div style="flex:1"><div style="font-size:0.9rem;color:var(--ink)">'+esc(c.title||'Новая глава')+'</div><div style="font-size:0.78rem;color:var(--muted)">'+esc(b.title||'Неизвестная книга')+(c.date?' · '+esc(c.date):'')+'</div></div>'+
      '<span style="font-size:0.75rem;color:var(--red);flex-shrink:0">→</span></div>';
  }).join('');
  body.innerHTML=html;
}
// Realtime подписка на новые главы
let _chaptersNotifChannel = null;
function subscribeChapterNotifs(){
  // Realtime WebSocket отключён — зависает на этом соединении
  // Уведомления обновляются при открытии колокольчика через loadNotifs()
}


/* Catalog filters, editorial archive, and first-party analytics. */
function filterCatalog(books){
  const g=document.getElementById('catalog-genre'),t=document.getElementById('catalog-translator'),s=document.getElementById('catalog-access'),q=document.getElementById('catalog-query');
  if(!g||!t||!s||!q)return books;
  const genres=b=>String(b.genre||'').split(/[,;·]/).map(x=>x.trim()).filter(Boolean);
  function options(el,values,label){
    const old=el.value;el.replaceChildren(new Option(label,''));
    [...new Set(values)].filter(Boolean).sort((a,b)=>a.localeCompare(b,'ru')).forEach(v=>el.add(new Option(v,v)));
    if([...el.options].some(o=>o.value===old))el.value=old;
  }
  options(g,books.flatMap(genres),'Все жанры');
  options(t,books.map(b=>String(b.translator||'').trim()),'Все переводчики');
  const query=q.value.trim().toLocaleLowerCase('ru');
  const reset=document.getElementById('catalog-filter-reset');
  if(reset)reset.hidden=!(query||g.value||t.value||s.value);
  return books.filter(b=>(!g.value||genres(b).includes(g.value))&&(!t.value||String(b.translator||'').trim()===t.value)&&(!s.value||(s.value==='free'?!b.access_enabled:s.value==='preview'?b.access_enabled&&Number(b.free_chapters)>0:b.access_enabled))&&(!query||[b.title,b.author,b.translator,b.genre,b.tags].join(' ').toLocaleLowerCase('ru').includes(query)));
}
function resetCatalogFilters(){for(const id of ['catalog-query','catalog-genre','catalog-translator','catalog-access']){const el=document.getElementById(id);if(el)el.value='';}renderWorksGrid();}
let _catalogSession=null,_catalogDay='',_catalogEvents=new Set(),_analyticsChoice=null;
function readCatalogAnalyticsPreference(){
 const valid=v=>v==='yes'||v==='no';
 try{const v=window.localStorage.getItem('catalog-analytics');if(valid(v))return v;}catch(_){}
 try{const m=document.cookie.match(/(?:^|;\s*)catalog_analytics=(yes|no)(?:;|$)/);if(m)return m[1];}catch(_){}
 try{const v=window.sessionStorage.getItem('catalog-analytics');if(valid(v))return v;}catch(_){}
 return '';
}
function analyticsChoice(){return _analyticsChoice===null?readCatalogAnalyticsPreference():_analyticsChoice;}
function clearAnalyticsSession(){
 _catalogSession=null;_catalogEvents.clear();
 try{sessionStorage.removeItem('catalog-session');}catch(_){}
}
function setCatalogAnalytics(value){
 if(value!=='yes'&&value!=='no')return;
 _analyticsChoice=value;
 let durable=false;
 try{window.localStorage.setItem('catalog-analytics',value);durable=window.localStorage.getItem('catalog-analytics')===value;}catch(_){}
 try{window.sessionStorage.setItem('catalog-analytics',value);}catch(_){}
 try{
  if(!durable)document.cookie='catalog_analytics='+value+'; Max-Age=31536000; Path=/; SameSite=Lax; Secure';
  else document.cookie='catalog_analytics=; Max-Age=0; Path=/; SameSite=Lax; Secure';
 }catch(_){}
 if(value==='no')clearAnalyticsSession();
 renderAnalyticsChoice();
 const modal=document.getElementById('analytics-settings');if(modal)modal.classList.remove('active');
}
function renderAnalyticsChoice(){
 const choice=analyticsChoice(),panel=document.getElementById('catalog-analytics-panel');
 if(panel)panel.hidden=choice==='yes'||choice==='no';
 const el=document.getElementById('catalog-analytics-note');
 if(el)el.textContent=choice==='yes'?'Статистика посещений включена.':choice==='no'?'Статистика посещений отключена.':'Вы ещё не выбрали настройку.';
 const agree=document.getElementById('catalog-analytics-yes'),deny=document.getElementById('catalog-analytics-no');
 if(agree)agree.hidden=choice==='yes';if(deny)deny.hidden=choice==='no';
}
function openAnalyticsSettings(){
 renderAnalyticsChoice();const modal=document.getElementById('analytics-settings');if(modal)modal.classList.add('active');
}
window.addEventListener('storage',e=>{
 if(e.key==='catalog-analytics'||e.key===null){
  _analyticsChoice=null;
  if(analyticsChoice()!=='yes')clearAnalyticsSession();
  renderAnalyticsChoice();
 }
});
onSiteDomReady(renderAnalyticsChoice);
function recordCatalogStage(book,stage){
  if(currentUser?.role==='admin'||analyticsChoice()!=='yes')return;
  try{
    const day=moscowDay();
    if(_catalogDay!==day){_catalogDay=day;_catalogSession=null;_catalogEvents.clear();}
    if(!_catalogSession){
      try{const stored=JSON.parse(sessionStorage.getItem('catalog-session')||'null');if(stored?.day===day)_catalogSession=stored.id;}catch(_){}
      if(!_catalogSession){_catalogSession=crypto.randomUUID();try{sessionStorage.setItem('catalog-session',JSON.stringify({day,id:_catalogSession}));}catch(_){}}
    }
    const key=book+':'+stage;if(_catalogEvents.has(key))return;_catalogEvents.add(key);
    sb.rpc('record_catalog_event',{p_book:Number(book),p_session:_catalogSession,p_stage:stage}).then(r=>{if(r.error)_catalogEvents.delete(key);}).catch(()=>_catalogEvents.delete(key));
  }catch(_){}
}
function trackPreviewBoundary(book,idx){
  if(isFreePreviewChapter(book,idx)&&firstLockedChapter(book)===idx+1)recordCatalogStage(book,'preview_end');
}
const extEl=id=>document.getElementById(id);
function extButton(label,handler){const b=document.createElement('button');b.type='button';b.className='btn-plain';b.textContent=label;b.onclick=handler;return b;}
function extText(tag,value){const e=document.createElement(tag);e.textContent=String(value??'');return e;}
function extRow(parent,parts){const e=document.createElement('div');e.className='ch-row';e.style.flexWrap='wrap';for(const part of parts)e.append(typeof part==='string'?extText('span',part):part);parent.append(e);return e;}
function extFillBooks(el,allLabel,books=getData('books',[])){const value=el.value;el.replaceChildren(new Option(allLabel,''));books.forEach(b=>el.add(new Option(b.title,b.id)));if([...el.options].some(o=>o.value===value))el.value=value;}
async function extRpc(name,args={}){const {data,error}=await sb.rpc(name,args);if(error)throw new Error(error.message);return data;}
function clearExtendedAdmin(){for(const id of ['revision-list','revision-detail','sales-results','promo-list','translator-admin-results','translator-admin-draft']){const e=extEl(id);if(e)e.replaceChildren();}}
let _revisionCursor=null,_revisionRequest=0;
async function renderRevisionHistory(reset=false){
 const el=extEl('revision-list'),sel=extEl('revision-book');if(!el||!sel)return;
 extFillBooks(sel,'Все произведения');
 if(reset){_revisionCursor=null;el.replaceChildren();extEl('revision-detail').replaceChildren();}
 const generation=++_revisionRequest;
 try{
  const rows=await extRpc('admin_revision_list',{p_book:sel.value?Number(sel.value):null,p_before:_revisionCursor});
  if(generation!==_revisionRequest||!extEl('page-admin').classList.contains('active'))return;
  if(!rows.length&&reset)el.append(extText('p','История пока пуста.'));
  for(const r of rows){
   const desc=(r.entity==='chapters'?'Глава: ':'Произведение: ')+(r.title||r.entity_id)+' · '+fmtDateTime(r.changed_at)+' · '+(r.operation==='DELETE'?'Удаление':'Изменение');
   extRow(el,[desc,extButton('Посмотреть',()=>viewRevision(r))]);
  }
  _revisionCursor=rows.length?rows[rows.length-1].revision_id:null;
  extEl('revision-more').hidden=rows.length<50;
 }catch(e){el.append(extText('p','Ошибка: '+e.message));}
}
async function viewRevision(r){
 const el=extEl('revision-detail');el.replaceChildren(extText('p','Загрузка…'));
 try{
 const d=await extRpc('admin_revision_detail',{p_revision:r.revision_id});
 if(!extEl('page-admin').classList.contains('active'))return;
 el.replaceChildren(extText('h3',d?.title||'Версия'));
 const area=extText('textarea',r.entity==='chapters'?(d.text||''):JSON.stringify(d,null,2));area.readOnly=true;area.style.cssText='width:100%;min-height:180px';el.append(area);
 if(r.entity==='chapters')el.append(extButton('Восстановить эту версию',async()=>{
   if(!window.confirm('Восстановить главу? Текущая версия будет сохранена в истории.'))return;
   try{await extRpc('admin_restore_chapter',{p_revision:r.revision_id});await loadSiteData();await renderRevisionHistory(true);_alert('Глава восстановлена.');}catch(e){_alert(e.message);}
 }));
 }catch(e){el.replaceChildren(extText('p',e.message));}
}
let _salesRequest=0;
async function reconcilePendingSales(){
 const btn=extEl('reconcile-sales-btn'),msg=extEl('reconcile-sales-msg'),uid=currentUser?.uid;
 if(!uid||currentUser.role!=='admin'||!btn||btn.disabled)return;
 btn.disabled=true;msg.textContent='Проверяем ожидающие платежи напрямую в Platega…';
 try{
  const {data,error}=await sb.functions.invoke('platega-webhook',{body:{action:'reconcile',scope:'admin'}});
  if(currentUser?.uid!==uid)return;
  if(error||!data)throw Error('Сверка недоступна. Проверьте двухфакторную авторизацию и повторите позже.');
  const r=data.results||{},labels={confirmed:'Подтверждено',resolved_other:'Прочие завершённые статусы',pending:'Ожидают оплаты',amount_or_currency_mismatch:'Расхождение суммы или валюты',payload_mismatch:'Расхождение данных заказа',provider_unavailable:'API Platega недоступен',database_error:'Ошибка базы',temporary_failure:'Временная ошибка',transaction_mismatch:'Расхождение идентификатора',merchant_mismatch:'Расхождение магазина',unsupported_status:'Неизвестный статус',verification_mismatch:'Проверка отклонена',ignored_terminal:'Итоговый статус сохранён',ignored_stale:'Устаревший статус пропущен'};
  msg.textContent='Проверено: '+Number(data.checked||0)+'. '+Object.entries(r).map(([k,v])=>(labels[k]||'Другая причина')+': '+Number(v)).join(' · ');
  await loadAccess();await renderSalesOverview();
 }catch(e){if(currentUser?.uid===uid)msg.textContent=e.message||'Не удалось проверить платежи.';}
 finally{btn.disabled=false;}
}
async function renderSalesOverview(){
 const el=extEl('sales-results');if(!el)return;const gen=++_salesRequest;el.replaceChildren(extText('p','Загрузка…'));
 try{
 const days=Number(extEl('sales-days').value);
 const [d,funnel]=await Promise.all([extRpc('admin_sales_overview',{p_days:days}),extRpc('admin_purchase_funnel',{p_days:days})]);
 if(gen!==_salesRequest||!extEl('page-admin').classList.contains('active'))return;
 const rows=d.books||[],sum=k=>rows.reduce((n,b)=>n+Number(b[k]||0),0),money=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
 el.replaceChildren(extText('h3','Подтверждённые платежи: '+money(sum('confirmed_amount'))),extText('p','Покупки: '+sum('confirmed')+' · Ожидают: '+sum('pending')+' · Прочие статусы: '+sum('other')));
 const stats=document.createElement('div');stats.className='works-grid';
 for(const [label,k] of [['Открытия карточек','card'],['Начали читать','read'],['Открыли границу отрывка','preview_end'],['Открыли окно оплаты','checkout']]){
 const card=document.createElement('div');card.className='work-card';card.append(extText('small',label),extText('h3',sum(k)));stats.append(card);}
 el.append(stats,extText('p','События: отдельные сессии по книге и дню, не уникальные люди. Платежи — записи Platega в текущем статусе CONFIRMED, до комиссий. История событий начинается после установки.'));
 const funnelBox=document.createElement('div');funnelBox.style.cssText='padding:14px 0;margin:16px 0;border-top:1px solid var(--divider);border-bottom:1px solid var(--divider)';
 funnelBox.append(extText('h3','Воронка покупок'));
 const base=Number(funnel.card)||0;
 for(const [label,k] of [['Открыли карточку','card'],['Открыли главу','read'],['Открыли окно оплаты после чтения','checkout'],['Подтверждённая покупка','purchased']]){
  const n=Number(funnel[k])||0,pct=base?Math.min(100,n/base*100):0;
  const row=extText('p',label+': '+n+' · '+(base?pct.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%':'—'));
  const track=document.createElement('div');track.style.cssText='height:9px;border-radius:4px;background:var(--divider);overflow:hidden';
  const fill=document.createElement('div');fill.style.cssText='height:100%;background:var(--red);width:'+pct+'%';track.append(fill);funnelBox.append(row,track);
 }
 funnelBox.append(extText('p','До последней бесплатной главы дошли: '+Number(funnel.preview_end||0)+'. Учитывается её открытие, а не факт полного прочтения.'));
 funnelBox.append(extText('small','Последовательность событий внутри одной сессии, одной книги и одного дня по московскому времени. Покупки без этой последовательности, в другом браузере или на другой день учитываются в продажах, но не в этой воронке.'));
 el.append(funnelBox);
 const table=document.createElement('div');
 for(const b of rows)extRow(table,[b.title,'Карточки: '+b.card+' · Чтение: '+b.read+' · Граница: '+b.preview_end+' · Оплата: '+b.checkout,'Покупки: '+b.confirmed+' · '+money(b.confirmed_amount)]);
 el.append(table);
 }catch(e){el.replaceChildren(extText('p',e.message));}
}
async function renderPromos(){
 const el=extEl('promo-list');if(!el)return;extFillBooks(extEl('promo-book'),'Все произведения');
 try{const rows=await extRpc('admin_list_promos');if(!extEl('page-admin').classList.contains('active'))return;el.replaceChildren();
 for(const r of rows){
 const book=getData('books',[]).find(b=>String(b.id)===String(r.book_id));
 const used=Number(r.issued_count||0),limit=r.max_uses;
 const status=!r.enabled?'Выключен':r.expires_at&&Date.parse(r.expires_at)<=Date.now()?'Истёк':limit!=null&&used>=limit?'Лимит исчерпан':'Включён';
 extRow(el,[r.code+' · −'+r.percent+'% · '+(book?.title||'Все произведения')+' · '+status+' · Активаций: '+used+' / '+(limit??'∞')+' · Оплачено: '+r.confirmed_sales+' · '+(r.expires_at?'До '+fmtDateTime(r.expires_at):'Бессрочно'),
 extButton('Редактировать',()=>{extEl('promo-code').value=r.code;extEl('promo-percent').value=r.percent;extEl('promo-book').value=r.book_id??'';extEl('promo-expires').value=toLocalInput(r.expires_at);extEl('promo-max-uses').value=r.max_uses??'';extEl('promo-enabled').checked=r.enabled;}),
 extButton(r.enabled?'Выключить':'Включить',async()=>{try{await extRpc('admin_save_promo_v2',{p_code:r.code,p_percent:r.percent,p_book:r.book_id,p_expires:r.expires_at,p_enabled:!r.enabled,p_max_uses:r.max_uses});await renderPromos();}catch(e){_alert(e.message);}})]);}
 if(!rows.length)el.append(extText('p','Промокодов пока нет.'));
 }catch(e){el.replaceChildren(extText('p',e.message));}
}
async function savePromo(){
 const code=extEl('promo-code').value.trim().toUpperCase(),percent=Number(extEl('promo-percent').value),book=extEl('promo-book').value,expires=extEl('promo-expires').value,rawLimit=extEl('promo-max-uses').value.trim(),limit=rawLimit?Number(rawLimit):null;
 if(!/^[A-Z0-9_-]{3,32}$/.test(code)||!Number.isInteger(percent)||percent<1||percent>90){_alert('Код: 3–32 латинских символа, цифры, дефис или подчёркивание. Скидка: 1–90%.');return;}
 if(limit!==null&&(!Number.isSafeInteger(limit)||limit<1||limit>1000000)){_alert('Лимит должен быть целым числом от 1 до 1000000. Пустое поле — без лимита.');return;}
 try{const expiry=moscowInputToIso(expires);if(!window.confirm('Сохранить промокод '+code+' со скидкой '+percent+'%?'))return;
 await extRpc('admin_save_promo_v2',{p_code:code,p_percent:percent,p_book:book?Number(book):null,p_expires:expiry,p_enabled:extEl('promo-enabled').checked,p_max_uses:limit});
 extEl('promo-code').value='';extEl('promo-max-uses').value='';extEl('promo-enabled').checked=true;await renderPromos();}catch(e){_alert(e.message);}
}
async function renderTranslatorWorkspace(){
 const el=extEl('translator-workspace');if(!el||!currentUser)return;
 const uid=currentUser.uid;el.hidden=true;el.replaceChildren();
 try{const d=await extRpc('my_translator_workspace');
 if(currentUser?.uid!==uid||!extEl('page-profile').classList.contains('active')||(!d.books?.length&&!d.drafts?.length))return;
 el.hidden=false;el.append(extText('h3','Кабинет переводчика'),extText('p','Здесь можно отправлять главы назначенных произведений на проверку. Публикация выполняется администратором.'));
 if(d.books.length){const select=document.createElement('select');d.books.forEach(b=>select.add(new Option(b.title,b.id)));
 const title=document.createElement('input');title.placeholder='Название главы';title.maxLength=200;
 const body=document.createElement('textarea');body.placeholder='Текст главы';body.maxLength=200000;body.style.cssText='width:100%;min-height:200px';
 for(const node of [select,title,body]){const wrap=document.createElement('div');wrap.className='form-group';wrap.append(node);el.append(wrap);}
 const btn=extButton('Отправить на проверку',async()=>{btn.disabled=true;try{await extRpc('submit_translator_draft',{p_book:Number(select.value),p_title:title.value,p_body:body.value});await renderTranslatorWorkspace();_alert('Черновик отправлен.');}catch(e){_alert(e.message);}finally{btn.disabled=false;}});el.append(btn);}
 for(const draft of d.drafts||[])extRow(el,[draft.title+' · '+({pending:'На проверке',accepted:'Принято',returned:'На доработку'}[draft.status]||draft.status)+(draft.feedback?' · '+draft.feedback:''),extButton('Открыть',async()=>{try{const data=await extRpc('translator_draft_detail',{p_id:draft.id});if(currentUser?.uid!==uid||!extEl('page-profile').classList.contains('active'))return;const area=extText('textarea',data.body);area.readOnly=true;area.style.cssText='width:100%;min-height:180px';el.append(area);}catch(e){_alert(e.message);}})]);
 }catch(_){}
}
async function renderTranslatorAdmin(){
 const el=extEl('translator-admin-results');if(!el)return;extFillBooks(extEl('assignment-book'),'Выберите произведение');
 try{
 const [d,users]=await Promise.all([extRpc('admin_translator_overview'),sb.from('users').select('id,nickname,email,banned').order('nickname')]);
 if(!extEl('page-admin').classList.contains('active'))return;
 if(users.error)throw users.error;
 const select=extEl('assignment-user');select.replaceChildren(new Option('Выберите аккаунт',''));for(const u of users.data||[])if(!u.banned)select.add(new Option((u.nickname||'Читатель')+' · '+(u.email||''),u.id));
 el.replaceChildren(extText('h3','Назначения'));
 for(const a of d.assignments||[])extRow(el,[a.title+' · '+a.nickname,extButton('Снять назначение',async()=>{if(!window.confirm('Снять права переводчика на эту книгу?'))return;try{await extRpc('admin_assign_translator',{p_book:a.book_id,p_user:a.user_id,p_enabled:false});await renderTranslatorAdmin();}catch(e){_alert(e.message);}})]);
 el.append(extText('h3','Черновики'));
 for(const dft of d.drafts||[])extRow(el,[dft.book_title+' · '+dft.title+' · '+dft.nickname+' · '+({pending:'На проверке',accepted:'Принято',returned:'На доработку'}[dft.status]||dft.status),extButton('Открыть',()=>reviewTranslatorDraft(dft))]);
 }catch(e){el.replaceChildren(extText('p',e.message));}
}
async function assignTranslator(){
 const book=Number(extEl('assignment-book').value),user=extEl('assignment-user').value;if(!book||!user){_alert('Выберите книгу и аккаунт.');return;}
 try{await extRpc('admin_assign_translator',{p_book:book,p_user:user,p_enabled:true});await renderTranslatorAdmin();}catch(e){_alert(e.message);}
}
async function reviewTranslatorDraft(d){
 const el=extEl('translator-admin-draft');el.replaceChildren(extText('p','Загрузка…'));
 try{const data=await extRpc('translator_draft_detail',{p_id:d.id});if(!extEl('page-admin').classList.contains('active'))return;
 el.replaceChildren(extText('h3',data.title));
 const area=extText('textarea',data.body);area.readOnly=true;area.style.cssText='width:100%;min-height:250px';el.append(area);
 el.append(extButton('Перенести в форму публикации',()=>{if(!window.confirm('Заполнить форму новой главы этим черновиком? Публикация произойдёт только после сохранения.'))return;adminCancelEdit();switchAdminTab('chapters');populateAdminBookSelect(data.book_id);extEl('admin-chapter-title').value=data.title;extEl('admin-chapter-text').value=data.body;window.scrollTo(0,0);}));
 if(data.status==='pending'){const feedback=document.createElement('textarea');feedback.placeholder='Комментарий переводчику';feedback.maxLength=2000;el.append(feedback);
 for(const [label,status] of [['Отметить принятым','accepted'],['Вернуть на доработку','returned']])el.append(extButton(label,async()=>{try{await extRpc('admin_review_translator_draft',{p_id:d.id,p_status:status,p_feedback:feedback.value});el.replaceChildren();await renderTranslatorAdmin();}catch(e){_alert(e.message);}}));}
 }catch(e){el.replaceChildren(extText('p',e.message));}
}

/* Private messaging. No message bodies or guest credentials in the catalog cache. */
const dmState={epoch:0,account:'',thread:null,rows:[],messages:new Map(),listSeq:0,readSeq:0,contactsSeq:0,busy:false,listBusy:false,readBusy:false,older:false,offset:0,admin:false,translator:false,retry:null,guest:null,badgeBusy:false,badgeSeq:0,badgeAccount:null,badgeGuest:null,unread:0,lastBadgeAt:0,deniedCredential:null};
const dmEl=id=>document.getElementById(id);
function dmNode(tag,text,cls){const node=document.createElement(tag);if(cls)node.className=cls;if(text!=null)node.textContent=String(text);return node;}
function dmButton(text,fn,cls='btn-plain'){const b=dmNode('button',text,cls);b.type='button';b.onclick=fn;return b;}
function dmVisible(){return !!dmEl('dm-modal')?.classList.contains('active');}
function dmIdentity(){return _liveAccessToken?.user?.id||'';}
function dmCredential(){return _liveAccessToken?.access_token||dmState.guest||null;}
function dmBackgroundBlocked(){return !!(dmIdentity()&&currentUser?.uid!==dmIdentity())||!!(dmState.deniedCredential&&dmState.deniedCredential===dmCredential());}
function dmRandomHex(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');}
function dmUuid(){
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
 const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 const h=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
function dmGuestKey(create=false){
 if(dmState.guest)return dmState.guest;
 for(const n of ['localStorage','sessionStorage'])try{const v=window[n].getItem('private-chat-guest-v1');if(/^[0-9a-f]{64}$/.test(v||'')){dmState.guest=v;return v;}}catch(_){}
 if(!create)return null;
 const v=dmRandomHex();let saved=false;
 for(const n of ['localStorage','sessionStorage'])try{window[n].setItem('private-chat-guest-v1',v);if(window[n].getItem('private-chat-guest-v1')===v)saved=true;}catch(_){}
 dmState.guest=v;
 if(!saved)dmNotice('Браузер запрещает хранение ключа. После перезагрузки гостевой диалог будет недоступен.');
 return v;
}
function dmNotice(text=''){
 const e=dmEl('dm-notice');if(!e)return;
 e.textContent=text||(!dmIdentity()?'Вы пишете как гость. Ответ будет доступен в этом браузере, пока сохранён ключ переписки. На общем устройстве лучше войти в аккаунт или завершить гостевой сеанс.':'');
}
function dmError(e){
 const s=String(e?.message||e||'');
 if(s.includes('dm_forbidden'))return 'Нет доступа к диалогу. Если вы администратор, подтвердите двухфакторный вход.';
 if(s.includes('dm_rate_limited'))return 'Слишком много сообщений или новых диалогов. Попробуйте позже.';
 if(s.includes('dm_closed'))return 'Обращение закрыто администрацией.';
 if(s.includes('dm_invalid_message'))return 'Введите сообщение от 1 до 6000 символов.';
 return 'Не удалось выполнить запрос. Проверьте подключение и повторите попытку.';
}
function dmValid(epoch,account){return dmVisible()&&epoch===dmState.epoch&&account===dmIdentity();}
async function dmRpc(action,args={},createGuest=false){
 const account=dmIdentity(),guest=account?null:dmGuestKey(createGuest),credential=dmCredential();
 if(!account&&!guest)throw new Error('dm_guest_key_required');
 const request=sb.rpc('private_chat',{p_action:action,p_guest:guest,...args});
 const ctrl=typeof AbortController==='function'?new AbortController():null;
 let timer;
 try{
  const result=await Promise.race([ctrl&&typeof request.abortSignal==='function'?request.abortSignal(ctrl.signal):request,new Promise((_,reject)=>{timer=setTimeout(()=>{ctrl?.abort();reject(new Error('timeout'));},12000);})]);
  if(account!==dmIdentity())throw new Error('dm_forbidden');
  if(result.error){
   if(['unread','list'].includes(action)&&String(result.error.message||'').includes('dm_forbidden')&&credential===dmCredential())dmState.deniedCredential=credential;
   throw new Error(result.error.message||'request failed');
  }
  if(['unread','list'].includes(action)&&credential===dmCredential())dmState.deniedCredential=null;
  return result.data;
 }finally{clearTimeout(timer);}
}
function dmUnreadCount(){
 const identity=dmIdentity();
 return dmState.badgeAccount===identity&&(identity||dmState.badgeGuest===dmState.guest)?dmState.unread:0;
}
function dmSetBadge(n){
 const count=Math.max(0,Math.floor(Number(n)||0));
 dmState.unread=count;dmState.badgeAccount=dmIdentity();dmState.badgeGuest=dmState.guest;
 document.querySelectorAll('[data-dm-count]').forEach(x=>{x.hidden=!count;x.textContent=count>99?'99+':String(count);x.setAttribute('aria-label',count+' непрочитанных сообщений');});
 renderNotifBadge();
}
async function dmUpdateBadge(force=true){
 if(document.hidden||(!dmIdentity()&&!dmGuestKey())||dmBackgroundBlocked()||dmState.badgeBusy||(!force&&Date.now()-dmState.lastBadgeAt<60000))return;
 const identity=dmIdentity(),key=dmState.guest,seq=++dmState.badgeSeq;
 dmState.badgeBusy=true;dmState.lastBadgeAt=Date.now();
 const valid=()=>seq===dmState.badgeSeq&&identity===dmIdentity()&&(identity||key===dmState.guest);
 try{const d=await dmRpc('unread');if(valid())dmSetBadge(d?.unread);}
 catch(e){if(valid()&&String(e?.message||'').includes('dm_forbidden'))dmSetBadge(0);}
 finally{if(seq===dmState.badgeSeq)dmState.badgeBusy=false;}
}
function dmAuthChanged(account){
 if(dmState.account!==account){closePrivateChat();resetNotifIdentity();dmState.account=account;++dmState.badgeSeq;dmState.badgeBusy=false;dmState.lastBadgeAt=0;dmSetBadge(0);}
 dmUpdateBadge();
}
function dmResetConversation(){
 dmState.thread=null;dmState.messages.clear();dmState.retry=null;dmState.older=false;++dmState.readSeq;++dmState.contactsSeq;
 dmState.readBusy=false;
 dmEl('dm-send').disabled=false;
 dmEl('dm-body').value='';dmEl('dm-messages').replaceChildren();dmEl('dm-contacts').replaceChildren();
 dmEl('dm-chat-title').textContent='';dmEl('dm-chat-subtitle').textContent='';dmEl('dm-chat-panel').hidden=true;dmEl('dm-contact-panel').hidden=true;dmEl('dm-empty').hidden=false;dmEl('dm-layout').dataset.view='list';
 dmEl('dm-more-messages').hidden=true;dmEl('dm-compose').hidden=false;dmEl('dm-closed-note').hidden=true;
 dmEl('dm-close-thread').hidden=true;
}
function closePrivateChat(){
 const modal=dmEl('dm-modal');if(!modal)return;
 modal.classList.remove('active');++dmState.epoch;++dmState.listSeq;dmState.busy=false;dmState.listBusy=false;dmState.rows=[];dmState.admin=false;dmState.translator=false;
 dmResetConversation();dmEl('dm-list').replaceChildren();dmEl('dm-notice').textContent='';dmEl('dm-contact-search').value='';
 dmEl('dm-support').hidden=true;dmEl('dm-contacts-btn').hidden=true;dmEl('dm-more-threads').hidden=true;dmEl('dm-forget').hidden=true;
 dmEl('dm-send').disabled=false;dmEl('dm-support').disabled=false;dmEl('dm-contacts-btn').disabled=false;
}
async function openPrivateChat(){
 if(dmVisible())return;
 closePrivateChat();closeBurger();dmState.account=dmIdentity();
 const modal=dmEl('dm-modal');modal.classList.add('active');dmNotice();
 try{if(!dmState.account)dmGuestKey(true);}
 catch(_){dmNotice('Браузер не поддерживает безопасный гостевой ключ. Войдите в аккаунт.');return;}
 dmEl('dm-forget').hidden=!!dmState.account;dmEl('dm-list').replaceChildren(dmNode('p','Загрузка диалогов…'));
 await dmLoadList(true);
}
function dmRenderList(){
 const list=dmEl('dm-list');list.replaceChildren();
 for(const [kind,label] of [['support',dmState.admin?'Обращения читателей и гостей':'Поддержка'],['team','Команда переводчиков']]){
  const rows=dmState.rows.filter(x=>x.kind===kind);
  if(!rows.length)continue;
  list.append(dmNode('h4',label));
  for(const r of rows){
   const b=dmButton('',()=>dmOpenThread(r),'dm-thread'+(dmState.thread?.id===r.id?' active':''));
   const top=dmNode('span',null,'dm-thread-title');top.append(dmNode('strong',r.title||'Диалог'));
   if(Number(r.unread)>0)top.append(dmNode('span',r.unread,'dm-count'));
   b.append(top,dmNode('span',r.closed?'Закрыто · '+(r.last_body||''):r.last_body||'Нет сообщений','dm-thread-preview'));
   list.append(b);
  }
 }
 if(!dmState.rows.length)list.append(dmNode('p','Диалогов пока нет.'));
}
async function dmLoadList(reset=true,more=false){
 if(!dmVisible()||dmState.listBusy)return;
 const epoch=dmState.epoch,account=dmIdentity(),seq=++dmState.listSeq;
 dmState.listBusy=true;
 try{
  const d=await dmRpc('list',{p_offset:more?dmState.offset:0});
  if(!dmValid(epoch,account)||seq!==dmState.listSeq)return;
  dmState.admin=!!d.admin;dmState.translator=!!d.translator;
  const rows=Array.isArray(d.threads)?d.threads:[];
  if(more){const map=new Map(dmState.rows.map(x=>[x.id,x]));rows.forEach(x=>map.set(x.id,x));dmState.rows=[...map.values()];dmState.offset+=rows.length;}
  else{dmState.rows=rows;dmState.offset=rows.length;}
  dmEl('dm-support').hidden=dmState.admin||dmState.rows.some(x=>x.kind==='support');
  dmEl('dm-contacts-btn').hidden=!(dmState.admin||dmState.translator);
  dmEl('dm-more-threads').hidden=rows.length<50;
  if(dmState.thread){const fresh=dmState.rows.find(x=>x.id===dmState.thread.id);if(fresh){dmState.thread=fresh;dmEl('dm-chat-title').textContent=fresh.title||'Диалог';}}
  dmRenderList();dmUpdateBadge();
 }catch(e){if(dmValid(epoch,account)&&seq===dmState.listSeq){dmNotice(dmError(e));if(!dmState.rows.length)dmEl('dm-list').replaceChildren(dmNode('p','Не удалось загрузить диалоги. Нажмите «Обновить».'));}}
 finally{if(seq===dmState.listSeq)dmState.listBusy=false;}
}
function dmBack(){
 dmResetConversation();dmRenderList();dmNotice();dmLoadList(true);
}
async function dmStart(kind,peer=null){
 if(!dmVisible()||dmState.busy)return;
 const epoch=dmState.epoch,account=dmIdentity();dmState.busy=true;
 dmEl('dm-support').disabled=true;dmEl('dm-contacts-btn').disabled=true;
 try{
  const r=await dmRpc('start',{p_kind:kind,p_peer:peer},true);
  if(!dmValid(epoch,account))return;
  await dmLoadList(true);
  if(!dmValid(epoch,account))return;
  const found=dmState.rows.find(x=>x.id===r.id);
  if(found)await dmOpenThread(found);
  else await dmOpenThread({id:r.id,kind,title:kind==='support'&&!dmState.admin?'Администрация':'Диалог',closed:false});
 }catch(e){if(dmValid(epoch,account))dmNotice(dmError(e));}
 finally{if(dmValid(epoch,account)){dmState.busy=false;dmEl('dm-support').disabled=false;dmEl('dm-contacts-btn').disabled=false;}}
}
async function dmOpenThread(row){
 if(!dmVisible())return;
 dmResetConversation();dmState.thread=row;dmEl('dm-empty').hidden=true;dmEl('dm-chat-panel').hidden=false;dmEl('dm-layout').dataset.view='chat';
 dmEl('dm-chat-title').textContent=row.title||'Диалог';
 dmEl('dm-chat-subtitle').textContent=row.kind==='team'?'Закрытая рабочая переписка':'Обращение к администрации';
 dmEl('dm-close-thread').hidden=!(dmState.admin&&row.kind==='support');
 dmEl('dm-messages').append(dmNode('p','Загрузка сообщений…','dm-empty'));
 dmRenderList();dmNotice();await dmRead(false,true);
}
function dmShowContacts(){
 if(!(dmState.admin||dmState.translator)||!dmVisible())return;
 dmResetConversation();dmEl('dm-empty').hidden=true;dmEl('dm-contact-panel').hidden=false;dmEl('dm-layout').dataset.view='chat';
 dmEl('dm-contact-search').value='';dmLoadContacts();
}
async function dmLoadContacts(){
 const epoch=dmState.epoch,account=dmIdentity(),seq=++dmState.contactsSeq,box=dmEl('dm-contacts');
 box.replaceChildren(dmNode('p','Загрузка…'));
 try{
  const rows=await dmRpc('contacts',{p_search:dmEl('dm-contact-search').value.trim()});
  if(!dmValid(epoch,account)||seq!==dmState.contactsSeq||dmEl('dm-contact-panel').hidden)return;
  box.replaceChildren();
  for(const r of rows||[]){
   const row=dmNode('div',null,'dm-contact');
   const label={admin:'Администратор',translator:'Переводчик',reader:'Читатель'}[r.role]||'Участник';
   row.append(dmNode('span',(r.nickname||'Без ника')+' · '+label));
   const actions=dmNode('div',null,'analytics-actions');
   if(dmState.admin&&r.role!=='admin')actions.append(dmButton('Обращение',()=>dmStart('support',r.id)));
   if(r.role==='admin'||(dmState.admin&&r.role==='translator'))actions.append(dmButton('Рабочий диалог',()=>dmStart('team',r.id)));
   row.append(actions);box.append(row);
  }
  if(!rows?.length)box.append(dmNode('p','Ничего не найдено.'));
 }catch(e){if(dmValid(epoch,account)&&seq===dmState.contactsSeq)box.replaceChildren(dmNode('p',dmError(e)));}
}
function dmRenderMessages(older,forceBottom){
 const box=dmEl('dm-messages'),before=box.scrollHeight,top=box.scrollTop,nearBottom=before-top-box.clientHeight<70;
 const rows=[...dmState.messages.values()].sort((a,b)=>Number(a.id)-Number(b.id));
 const frag=document.createDocumentFragment();
 for(const m of rows){
  const node=dmNode('article',null,'dm-bubble'+(m.mine?' mine':''));
  const name=m.mine?'Вы':(m.sender_name||'Собеседник')+(m.sender_admin?' · Администрация':'');
  node.append(dmNode('small',name+' · '+fmtDateTime(m.created_at)),dmNode('p',m.body));frag.append(node);
 }
 if(!rows.length)frag.append(dmNode('p','Здесь пока нет сообщений. Напишите первым.','dm-empty'));
 box.replaceChildren(frag);
 if(older)box.scrollTop=top+box.scrollHeight-before;else if(forceBottom||nearBottom)box.scrollTop=box.scrollHeight;else box.scrollTop=top;
}
async function dmRead(older=false,forceBottom=false){
 if(!dmState.thread||!dmVisible()||dmState.readBusy||document.hidden)return;
 const epoch=dmState.epoch,account=dmIdentity(),tid=dmState.thread.id,seq=++dmState.readSeq;
 const before=older?Math.min(...[...dmState.messages.keys()].map(Number)):null;
 if(older&&!Number.isFinite(before))return;
 dmState.readBusy=true;
 try{
  const d=await dmRpc('read',{p_thread:tid,p_before:before});
  if(!dmValid(epoch,account)||seq!==dmState.readSeq||dmState.thread?.id!==tid)return;
  const rows=Array.isArray(d.messages)?d.messages:[];
  let changed=forceBottom||older;
  for(const r of rows){const key=String(r.id);if(!dmState.messages.has(key)){changed=true;dmState.messages.set(key,r);}}
  if(older||!dmState.older){dmEl('dm-more-messages').hidden=rows.length<50;dmState.older=older;}
  dmState.thread.closed=!!d.closed;
  dmEl('dm-compose').hidden=!!d.closed;dmEl('dm-closed-note').hidden=!d.closed;
  dmEl('dm-close-thread').textContent=d.closed?'Открыть обращение':'Закрыть обращение';
  if(changed)dmRenderMessages(older,forceBottom);
  if(!older){const r=dmState.rows.find(x=>x.id===tid);if(r&&r.unread){r.unread=0;dmRenderList();}}
  dmUpdateBadge();
 }catch(e){if(dmValid(epoch,account)&&seq===dmState.readSeq){dmNotice(dmError(e));if(String(e.message).includes('dm_forbidden')){dmResetConversation();dmRenderList();}else if(!dmState.messages.size){dmEl('dm-messages').replaceChildren(dmButton('Повторить загрузку',()=>dmRead(false,true)));}}}
 finally{if(seq===dmState.readSeq)dmState.readBusy=false;}
}
async function dmSend(){
 if(!dmVisible()||!dmState.thread||dmState.busy||dmState.thread.closed)return;
 const body=dmEl('dm-body').value.trim();if(!body||body.length>6000){dmNotice('Введите сообщение от 1 до 6000 символов.');return;}
 const epoch=dmState.epoch,account=dmIdentity(),tid=dmState.thread.id;
 const retry=dmState.retry&&dmState.retry.tid===tid&&dmState.retry.body===body?dmState.retry:{tid,body,id:dmUuid()};
 dmState.retry=retry;dmState.busy=true;dmEl('dm-send').disabled=true;
 try{
  await dmRpc('send',{p_thread:tid,p_body:body,p_client:retry.id});
  if(!dmValid(epoch,account)||dmState.thread?.id!==tid)return;
  if(dmEl('dm-body').value.trim()===body)dmEl('dm-body').value='';
  dmState.retry=null;dmNotice();
  // Cancel an older read result so the newly sent message is always refreshed.
  ++dmState.readSeq;dmState.readBusy=false;
  await dmRead(false,true);await dmLoadList(true);
 }catch(e){if(dmValid(epoch,account)&&dmState.thread?.id===tid)dmNotice(dmError(e));}
 finally{if(dmValid(epoch,account)){dmState.busy=false;dmEl('dm-send').disabled=false;}}
}
async function dmToggleThread(){
 const row=dmState.thread;if(!row||!dmState.admin||row.kind!=='support'||dmState.busy)return;
 const epoch=dmState.epoch,account=dmIdentity();dmState.busy=true;
 try{await dmRpc(row.closed?'reopen':'close',{p_thread:row.id});if(dmValid(epoch,account)&&dmState.thread?.id===row.id){++dmState.readSeq;dmState.readBusy=false;await dmRead(false,true);await dmLoadList(true);}}
 catch(e){if(dmValid(epoch,account))dmNotice(dmError(e));}
 finally{if(dmValid(epoch,account))dmState.busy=false;}
}
function dmForgetGuest(){
 if(dmIdentity()||!confirm('Завершить гостевой сеанс? Ключ будет удалён из браузера, доступ к этой переписке будет потерян. Сообщения на сервере не удаляются.'))return;
 closePrivateChat();for(const n of ['localStorage','sessionStorage'])try{window[n].removeItem('private-chat-guest-v1');}catch(_){}
 dmState.guest=null;++dmState.badgeSeq;dmState.badgeBusy=false;dmState.lastBadgeAt=0;dmSetBadge(0);
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&dmVisible()){e.stopPropagation();closePrivateChat();}});
onSiteDomReady(()=>{
 dmState.account=dmIdentity();dmUpdateBadge();
 setInterval(()=>{if(document.hidden||dmBackgroundBlocked())return;if(dmVisible()){if(!dmState.busy){if(dmState.offset<=50)dmLoadList(true);if(dmState.thread)dmRead();}}else dmUpdateBadge(false);},15000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!dmBackgroundBlocked()){if(dmVisible()){dmLoadList(true);if(dmState.thread)dmRead();}else dmUpdateBadge();}});
});

// Offline download never passes an access code or trusts local unlock flags.
let offlineDownloadBusy=false;
function offlineStatus(bookId,msg){const el=document.getElementById('offline-save-status');if(el&&String(currentBookId)===String(bookId))el.textContent=msg;}
async function offlineRpc(chId,token,privateCopy=false){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),20000);
 try{
  const res=await fetch(SUPABASE_URL+'/rest/v1/rpc/'+(privateCopy?'get_offline_chapter':'get_chapter_text'),{method:'POST',cache:'no-store',credentials:'omit',signal:ctrl.signal,headers:{apikey:SUPABASE_ANON_KEY,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(privateCopy?{p_chapter_id:String(chId)}:{p_chapter_id:String(chId),p_code:null})});
  const data=await res.json().catch(()=>null);
  if(!res.ok){const m=String(data?.message||'');if(m.includes('rate_limited'))throw new Error('Достигнут серверный лимит. Уже сохранённые главы доступны. Продолжите загрузку после восстановления лимита: '+(privateCopy?'160 глав за 10 минут, 300 за сутки':'лимит бесплатного доступа')+'.');if(/no_access|not_published/.test(m))throw new Error('Доступ к главе не подтверждён сервером.');throw new Error('Сервер не выдал главу. Проверьте подключение и повторите.');}
  const row=Array.isArray(data)?data[0]:data;
  if(!row||typeof row.text!=='string'||!row.text.trim()||row.text==='__NO_ACCESS__')throw new Error('Сервер не подтвердил доступ к главе.');
  return {text:row.text,img:row.img};
 }finally{clearTimeout(timer);}
}
// Save raster images only; no external SVG, HTML, cookies or authenticated fetches.
async function offlineImage(value){
 const L=window.OfflineLibrary;
 if(!value)return '';
 const local=L.safeImage(value);
 if(local)return local;
 let url;try{url=new URL(value);}catch(_){return '';}
 if(url.protocol!=='https:'||url.username||url.password)return '';
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
 try{
  const res=await fetch(url.href,{mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:ctrl.signal});
  const mime=(res.headers.get('content-type')||'').split(';')[0].toLowerCase();
  if(!res.ok||!/^image\/(?:png|jpeg|gif|webp)$/.test(mime)||Number(res.headers.get('content-length'))>8000000)return '';
  const reader=res.body?.getReader();if(!reader)return '';
  const chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>8000000){await reader.cancel();return '';}chunks.push(value);}}finally{reader.releaseLock();}
  const blob=new Blob(chunks,{type:mime});
  const data=await new Promise((ok,fail)=>{const fr=new FileReader();fr.onload=()=>ok(fr.result);fr.onerror=()=>fail(fr.error);fr.readAsDataURL(blob);});
  return L.safeImage(data);
 }catch(_){return '';}finally{clearTimeout(timer);}
}
async function saveOfflineBook(bookId){
 if(offlineDownloadBusy)return;
 const L=window.OfflineLibrary;if(!L||!window.indexedDB||!crypto.subtle){_alert('Офлайн-хранилище недоступно. Откройте сайт в Safari или Chrome.');return;}
 if(!navigator.onLine){_alert('Для сохранения новых глав нужно подключение к интернету.');return;}
 const startUid=currentUser?.uid||null;
 let owner=L.PUBLIC,token=SUPABASE_ANON_KEY,privateCopy=false,saved=0,imagesMissed=0;
 const guard=()=>{if((currentUser?.uid||null)!==startUid||L.sessionUid()!==startUid||(privateCopy&&L.identity()?.scope!==owner))throw new Error('Аккаунт изменился. Загрузка остановлена.');};
 const btn=document.getElementById('offline-save-btn');
 offlineDownloadBusy=true;if(btn)btn.disabled=true;
 try{
  offlineStatus(bookId,'Проверяем доступ…');guard();
  // Get the current server state rather than cached book metadata.
  const br=await sb.from('books').select('id,title,author,access_enabled,free_chapters').eq('id',bookId).maybeSingle();
  guard();if(br.error||!br.data)throw new Error('Не удалось проверить произведение.');
  const book=br.data,paid=book.access_enabled===true;
  if(paid&&startUid){
    const u=await sb.auth.getUser();guard();
    if(u.error||u.data?.user?.id!==startUid)throw new Error('Не удалось подтвердить аккаунт. Повторите вход с интернетом.');
    const entitlement=await sb.rpc('offline_entitlements');guard();
    const rights=entitlement.data;
    if(entitlement.error||!rights||rights.banned||!Array.isArray(rights.books))throw new Error('Не удалось подтвердить право на офлайн-чтение. Повторите вход с интернетом.');
    if(currentUser?.role==='admin'&&!rights.admin&&!rights.books.some(id=>String(id)===String(bookId)))throw new Error('Подтвердите двухфакторную авторизацию администратора.');
    if(rights.books.some(id=>String(id)===String(bookId))){
      const session=await sb.auth.getSession();guard();
      if(session.error||session.data?.session?.user?.id!==startUid||!session.data.session.access_token)throw new Error('Обновите сеанс входа.');
      token=session.data.session.access_token;
      owner=L.beginPrivate(startUid);privateCopy=true;guard();
    }
  }
  const fresh=[];
  let chapterListComplete=false;
  for(let offset=0;offset<100000;offset+=500){
    const q=await sb.from('chapters').select('id,title,order,publish_at').eq('book_id',bookId).order('order',{ascending:true}).order('id',{ascending:true}).range(offset,offset+499);
    guard();if(q.error||!Array.isArray(q.data))throw new Error('Не удалось обновить оглавление.');
    fresh.push(...q.data);if(q.data.length<500){chapterListComplete=true;break;}
  }
  if(!chapterListComplete)throw new Error('Оглавление превышает поддерживаемый объём. Сохранение остановлено без изменения копии.');
  const published=fresh.filter(c=>!c.publish_at||Date.parse(c.publish_at)<=Date.now()).sort((a,b)=>(a.order||0)-(b.order||0)||(String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0));
  const preview=paid&&!privateCopy;
  const n=Number(book.free_chapters);
  const publicTarget=(paid?published.slice(0,Number.isSafeInteger(n)&&n>0?n:0):published).map((c,rank)=>({...c,rank}));
  const target=privateCopy?published.map((c,rank)=>({...c,rank})):publicTarget;
  guard();await L.reconcileBook(L.PUBLIC,{id:bookId,title:book.title,author:book.author,preview:paid},publicTarget);guard();
  if(privateCopy){await L.reconcileBook(owner,{id:bookId,title:book.title,author:book.author,preview:false},target);guard();}
  if(!target.length)throw new Error(preview?'Для сохранения этой книги сначала приобретите доступ и войдите в аккаунт.':'Нет опубликованных глав для сохранения.');
  if('serviceWorker' in navigator){const reg=await navigator.serviceWorker.getRegistration();if(!reg?.active||!('caches' in window)||!(await caches.match('/offline.html'))||!(await caches.match('/offline-store.js?v=10'))||!(await caches.match('/offline-reader.js?v=14'))||!(await caches.match('/offline-reader.css?v=12'))||!(await caches.match('/reader-controls.css?v=2')))throw new Error('Офлайн-приложение ещё не готово. Перезагрузите страницу и повторите.');}
  else throw new Error('Этот браузер не поддерживает офлайн-приложение.');
  await L.persist();guard();
  const existing=new Set((await L.chapters(owner,String(bookId))).map(c=>c.id));
  if(privateCopy){offlineStatus(bookId,'Подтверждён полный доступ. Подготавливаем '+target.length+' глав…');}
  const missing=target.filter(c=>!existing.has(String(c.id)));
  saved=target.length-missing.length;
  if(!missing.length){if(privateCopy){const rights=await sb.rpc('offline_entitlements');guard();if(rights.error||rights.data?.banned||!rights.data?.books?.some(id=>String(id)===String(bookId)))throw new Error('Не удалось обновить срок доступа.');await L.reconcile(startUid,rights.data.books);guard();}if(startUid&&currentUser?.uid===startUid){const p=getRP()['pos_'+bookId];if(p)await L.importPosition(owner,String(bookId),p);}offlineStatus(bookId,'Все '+target.length+' глав уже сохранены. Откройте офлайн-библиотеку.');return;}
  // Paid offline RPC has separate owner-only quotas and server-side watermark; do not parallelize or retry access/rate errors.
  for(const c of missing){
    guard();offlineStatus(bookId,'Сохранено '+saved+' из '+target.length+' глав…');
    const full=await offlineRpc(c.id,token,privateCopy);guard();
    const plain=full.text;const image=await offlineImage(full.img);guard();if(full.img&&!image)imagesMissed++;
    await L.save(owner,{id:bookId,title:book.title,author:book.author,total:target.length,preview},c,plain,image);guard();saved++;
  }
  if(startUid&&currentUser?.uid===startUid){const p=getRP()['pos_'+bookId];if(p)await L.importPosition(owner,String(bookId),p);}
  if(privateCopy&&saved===target.length){try{const previews=(await L.list()).filter(b=>b.owner===L.PUBLIC&&b.id===String(bookId)&&b.preview);if(previews.length){const p=await L.position(L.PUBLIC,String(bookId));if(p)await L.importPosition(owner,String(bookId),{ch:p.id,p:p.para||0,f:p.fraction||0,t:p.at});await L.remove(L.PUBLIC,String(bookId));}}catch(e){console.warn('preview cleanup:',e);}}
  offlineStatus(bookId,'Готово: '+saved+' глав. Теперь можно читать без интернета.'+(imagesMissed?' Не удалось сохранить иллюстрации: '+imagesMissed+'.':''));
 }catch(e){const msg=e?.message||'Ошибка загрузки';offlineStatus(bookId,(saved?'Сохранено '+saved+' гл. · ':'')+msg);if(!document.getElementById('offline-save-status')||String(currentBookId)!==String(bookId))_alert(msg);}
 finally{offlineDownloadBusy=false;if(btn)btn.disabled=false;const now=document.getElementById('offline-save-btn');if(now)now.disabled=false;}
}
window.addEventListener('online',()=>{if(currentUser){const uid=currentUser.uid;loadAccess().then(()=>{if(currentUser?.uid===uid)return syncOfflineReader(uid);}).catch(()=>{});}});

window.prepareOfflineTransition=async function(){
 const p=_posChapter;
 if(!p||!document.getElementById('page-chapter')?.classList.contains('active'))return;
 const L=window.OfflineLibrary;if(!L)return;
 const uid=currentUser?.uid||null,anchor=readAnchor(p.bookId,p.chId)||currentReadAnchor(),para=anchor.p;
 try{
  const books=(await L.list()).filter(b=>String(b.id)===String(p.bookId)&&(!b.expires||b.expires>Date.now())).sort((a,b)=>Number(b.owner!==L.PUBLIC)-Number(a.owner!==L.PUBLIC));
  for(const b of books){const chapters=await L.chapters(b.owner,b.id);if(!chapters.some(c=>c.id===String(p.chId)))continue;if((currentUser?.uid||null)!==uid)return;await L.setPosition(b.owner,b.id,String(p.chId),0,para,anchor.f||0);sessionStorage.setItem('offline-handoff-v3',JSON.stringify({book:String(b.id),owner:b.owner,uid:L.sessionUid()}));break;}
 }catch(_){}
};
window.__siteAppReady=true;
