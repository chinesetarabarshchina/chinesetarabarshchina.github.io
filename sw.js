// Cache static assets only. Never cache requests containing tokens, payments or API responses.
const CACHE='tarabar-v55-rotating-subscriptions';
const RELEASE='20261219-1';
const SHELL=['/index.html','/site-boot.js?v=20261219-1','/site-app.js?v=20261219-1','/offline.html','/reader-guide.pdf','/reader-guide-dragon.pdf','/reader-pager.js?v=3','/reader-pager.css?v=2','/reader-controls.css?v=2','/shop-site.css?v=1','/offline-store.js?v=10','/offline-reader.js?v=12','/offline-reader.css?v=10','/vendor/supabase-2.49.4.js','/public-catalog.json','/manifest.webmanifest','/icon-192.png','/icon-512-app.png','/icon-maskable.png'];
const STATIC=new Set([...SHELL,'/vendor/mammoth-1.6.0.js','/favicon.png']);
const OPTIONAL=new Set(['/reader-guide.pdf','/reader-guide-dragon.pdf','/public-catalog.json','/manifest.webmanifest','/icon-192.png','/icon-512-app.png','/icon-maskable.png']);
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(CACHE);
 await c.addAll(SHELL.filter(p=>!OPTIONAL.has(p)).map(p=>new Request(p,{cache:'reload'})));
 // A missing PDF/icon must never prevent an updated reader from taking control.
 await Promise.allSettled(SHELL.filter(p=>OPTIONAL.has(p)).map(async p=>{const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),6000);try{const r=await fetch(p,{cache:'reload',signal:ctrl.signal});if(r.ok&&!r.redirected)await c.put(p,r);}finally{clearTimeout(timer);}}));
 await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 const keys=await caches.keys();await Promise.all(keys.filter(k=>k.startsWith('tarabar-')&&k!==CACHE).map(k=>caches.delete(k)));
 await self.clients.claim();
 for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true}))client.postMessage({type:'SITE_RELEASE',release:RELEASE});
})()));
self.addEventListener('message',e=>{if(e.data?.type==='GET_SITE_RELEASE')e.source?.postMessage({type:'SITE_RELEASE',release:RELEASE});});
async function cachedFirst(req,key){
 const c=await caches.open(CACHE),saved=await c.match(key);
 if(saved)return saved;
 const res=await fetch(req,{cache:'no-store'});
 if(res.status===200&&!res.redirected)try{await c.put(key,res.clone());}catch(_){}
 return res;
}
async function fresh(req,key,main=false){
 const c=await caches.open(CACHE),ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),4500);
 try{
  const res=await fetch(req,{cache:'no-store',signal:ctrl.signal});
  if(res.ok){if(res.status===200&&!res.redirected)try{await c.put(key,res.clone());}catch(_){}return res;}
  if(res.status<500)return res;
 }catch(_){}finally{clearTimeout(timer);}
 if(main&&await c.match('/offline.html'))return Response.redirect(new URL('/offline.html',self.location.origin).href,302);
 return (await c.match(key))||Response.error();
}
self.addEventListener('fetch',e=>{
 const req=e.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==self.location.origin)return;
 if(req.mode==='navigate'){
  if((url.pathname==='/reader-guide.pdf'||url.pathname==='/reader-guide-dragon.pdf')&&!url.search)e.respondWith(fresh(req,url.pathname));
  else if(url.pathname==='/offline.html'&&!url.search)e.respondWith(fresh(req,'/offline.html'));
  else if((url.pathname==='/'||url.pathname==='/index.html')&&(!url.search||url.search==='?source=app'||/^\?refresh=\d+$/.test(url.search)))e.respondWith(fresh(req,'/index.html',true));
  return;
 }
 const key=url.pathname+url.search;
 if(key==='/manifest.webmanifest'||key==='/public-catalog.json'||key==='/reader-guide.pdf'||key==='/reader-guide-dragon.pdf')e.respondWith(fresh(req,key));
 else if((url.pathname==='/site-boot.js'||url.pathname==='/site-app.js')&&STATIC.has(key))e.respondWith(fresh(req,key));
 else if(STATIC.has(key))e.respondWith(cachedFirst(req,key));
});
