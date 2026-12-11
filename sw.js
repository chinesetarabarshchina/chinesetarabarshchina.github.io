// Cache only public static site assets; never cache database, auth or payment requests.
const CACHE='tarabar-v13';
const SHELL=['/index.html','/site-boot.js?v=20261211-12','/site-app.js?v=20261211-12','/vendor/supabase-2.49.4.js','/public-catalog.json'];
const STATIC=new Set([...SHELL,'/vendor/mammoth-1.6.0.js','/icon-192.png','/icon-512-app.png','/favicon.png','/manifest.webmanifest']);
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('tarabar-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
async function networkFirst(req,key){
  const cache=await caches.open(CACHE);
  try{
    const response=await fetch(req);
    if(response.ok){await cache.put(key,response.clone());return response;}
    return (await cache.match(key))||response;
  }catch(e){const saved=await cache.match(key);if(saved)return saved;throw e;}
}
self.addEventListener('fetch',e=>{
  const req=e.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==self.location.origin)return;
  if(req.mode==='navigate'){
    if((url.pathname==='/'||url.pathname==='/index.html')&&(!url.search||url.search==='?source=app'))e.respondWith(networkFirst(req,'/index.html'));
    return; // especially pay.html and auth/recovery links
  }
  const key=url.pathname+url.search;
  if(STATIC.has(key))e.respondWith(networkFirst(req,key));
});
