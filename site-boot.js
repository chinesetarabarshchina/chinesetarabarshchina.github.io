// Startup is independent of analytics, optional Word import, and Telegram's bridge.
(function(){
  'use strict';
  window.loadSiteDependency=function(src,check,ms){
    return new Promise((resolve,reject)=>{
      try{const already=check();if(already){resolve(already);return;}}catch(_){}
      const script=document.createElement('script');
      script.src=src;script.async=true;
      let done=false;
      const timer=setTimeout(()=>finish(new Error('Таймаут загрузки библиотеки')),ms);
      function finish(err){
        if(done)return;done=true;clearTimeout(timer);
        script.onload=script.onerror=null;
        if(err){script.remove();reject(err);}
        else {let result;try{result=check();}catch(_){}if(result)resolve(result);else reject(new Error('Библиотека недоступна'));}
      }
      script.onload=()=>finish(null);
      script.onerror=()=>finish(new Error('Не удалось загрузить библиотеку'));
      document.head.appendChild(script);
    });
  };
  let switching=false;
  async function switchOffline(){
    if(switching||navigator.onLine!==false||location.pathname.endsWith('/offline.html'))return;
    if(/access_token|refresh_token|type=recovery/.test(location.hash)||document.getElementById('page-admin')?.classList.contains('active'))return;
    switching=true;
    try{
      if(!('caches' in window)||!(await caches.match('/offline.html'))){switching=false;return;}
      if(typeof window.prepareOfflineTransition==='function')await Promise.race([window.prepareOfflineTransition(),new Promise(r=>setTimeout(r,700))]);
      if(navigator.onLine===false)location.replace('/offline.html');else switching=false;
    }catch(_){switching=false;}
  }
  window.addEventListener('offline',switchOffline);
  window.addEventListener('pageshow',switchOffline);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)switchOffline();});
  function reveal(){
    const loading=document.getElementById('loading-screen');if(loading)loading.remove();
    document.querySelectorAll('.fade-in').forEach(el=>el.classList.add('visible'));
  }
  async function fallback(){
    reveal();
    const banner=document.getElementById('global-err');
    if(banner){
      banner.replaceChildren();
      const p=document.createElement('span');
      p.textContent='Не удалось запустить сайт. Доступен резервный каталог. Для загрузки новых глав, входа и оплаты нужен доступ к серверу. Сохранённые главы доступны в офлайн-библиотеке.';
      const retry=document.createElement('button');retry.type='button';retry.textContent='Повторить';retry.style.margin='0 8px';retry.onclick=()=>location.reload();
      const hint=document.createElement('div');hint.textContent='В Telegram: ⋮ → «Открыть в браузере».';
      const offline=document.createElement('a');offline.href='offline.html';offline.textContent='Офлайн-библиотека';offline.style.margin='0 8px';
      banner.append(p,retry,offline,hint);banner.style.display='block';
    }
    const grid=document.getElementById('works-grid');if(!grid)return;
    let books=[];
    try{const cached=JSON.parse(localStorage.getItem('_siteCache')||'{}');if(Array.isArray(cached.books))books=cached.books;}catch(_){}
    try{
      const r=await fetch('public-catalog.json',{cache:'no-cache'});
      if(r.ok&&!books.length){const snapshot=await r.json();if(Array.isArray(snapshot.books))books=snapshot.books;}
    }catch(_){}
    grid.replaceChildren();
    for(const b of books){
      const card=document.createElement('div');card.className='work-card';card.style.cursor='default';
      for(const [cls,value] of [['work-badge',b.badge],['work-genre',b.genre],['work-title',b.title],['work-author',b.author],['translator-credit compact',b.translator?'Переводчик: '+b.translator:'']]){
        if(!value)continue;const el=document.createElement('div');el.className=cls;el.textContent=String(value);card.appendChild(el);
      }
      grid.appendChild(card);
    }
    if(!books.length){const p=document.createElement('p');p.textContent='Каталог недоступен. Повторите попытку в обычном браузере.';grid.appendChild(p);}
    // This offline mode intentionally provides no authentication or paid reading.
    const works=document.getElementById('works-grid');if(works)works.scrollIntoView({block:'start'});
  }
  async function start(){
    if(navigator.onLine===false){await switchOffline();if(switching)return;}
    try{
      // Telegram's optional Mini App bridge is not needed in an ordinary in-app browser.
      if(/tgWebAppData|tgWebAppVersion/.test(location.hash+location.search)||window.TelegramWebviewProxy){
        window.loadSiteDependency('https://telegram.org/js/telegram-web-app.js',()=>window.Telegram?.WebApp,3500).catch(()=>{});
      }
      await window.loadSiteDependency('vendor/supabase-2.49.4.js',()=>window.supabase?.createClient,9000);
      await window.loadSiteDependency('site-app.js?v=20261211-20',()=>window.__siteAppReady===true,10000);
    }catch(e){console.warn('Site startup failed:',e?.message);await fallback();}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
