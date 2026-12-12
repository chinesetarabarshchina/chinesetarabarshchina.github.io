// Isolated browser smoke test: no connection to Supabase, no real accounts or books.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');
async function until(page,fn){for(let i=0;i<80;i++){if(await page.evaluate(fn))return;await new Promise(r=>setTimeout(r,100));}throw Error('Reader condition did not become true');}
const root=path.resolve(__dirname,'..');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'};
let serverOffline=false;
const server=http.createServer((req,res)=>{
 if(serverOffline){res.writeHead(503,{'Cache-Control':'no-store'});res.end('Offline fixture');return;}
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname==='/test-online.html'){res.setHeader('content-type','text/html');res.end('<!doctype html><html><body><p>Online fixture</p><script src="/site-boot.js?v=20261212-02"></script></body></html>');return;}
 const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
 res.setHeader('content-type',mime[path.extname(file)]||'application/octet-stream');
 fs.createReadStream(file).pipe(res);
});

async function testOfflineEntitlements(){
 const vm=require('node:vm'),source=fs.readFileSync(path.join(root,'site-app.js'),'utf8');
 const start=source.indexOf('async function saveOfflineBook(bookId){'),end=source.indexOf("\nwindow.addEventListener('online'",start);
 assert.ok(start>=0&&end>start);
 for(const scenario of [{role:'admin',rights:{admin:true,books:[99],banned:false},want:15},{role:'user',rights:{admin:false,books:[99],banned:false},want:15},{role:'user',rights:{admin:false,books:[],banned:false},want:10},{role:'admin',rights:{admin:false,books:[],banned:false},want:0},{role:'user',rights:null,want:0},{role:null,rights:null,want:10},{role:'user',rights:{admin:false,books:[99],banned:true},want:0}]){
  const user=scenario.role?{uid:'fixture',role:scenario.role}:null, saved=[], messages=[],scope='private:fixture';
  const chapters=Array.from({length:15},(_,i)=>({id:String(i+1),title:'Chapter '+i,order:i,publish_at:null}));
  chapters.push({id:'scheduled',order:16,publish_at:'2099-01-01'});
  const L={PUBLIC:'public',sessionUid:()=>user?.uid||null,reconcileBook:async()=>{},identity:()=>({scope}),beginPrivate:()=>scope,persist:async()=>{},chapters:async()=>[],save:async(owner,meta,c)=>saved.push({owner,id:c.id,preview:meta.preview}),list:async()=>[]};
  const sb={auth:{getUser:async()=>({data:{user:{id:'fixture'}}}),getSession:async()=>({data:{session:{user:{id:'fixture'},access_token:'verified'}}})},rpc:async()=>({data:scenario.rights,error:scenario.role&&scenario.rights===null?new Error('network'):null}),from:table=>({select:()=>({eq:()=>table==='books'?{maybeSingle:async()=>({data:{id:99,title:'Fixture',access_enabled:true,free_chapters:10}})}:{order:()=>({order:()=>({range:async()=>({data:chapters})})})}})})};
  const ctx={window:{OfflineLibrary:L,indexedDB:{},caches:{}},crypto:{subtle:{}},navigator:{onLine:true,serviceWorker:{getRegistration:async()=>({active:true})}},caches:{match:async()=>true},document:{getElementById:()=>({})},currentBookId:99,currentUser:user,offlineDownloadBusy:false,SUPABASE_ANON_KEY:'anon',sb,offlineStatus:(_,s)=>messages.push(s),_alert:s=>messages.push(s),offlineRpc:async(id,token,priv)=>{assert.equal(priv,scenario.want===15);assert.equal(token,priv?'verified':'anon');return {text:'test'};},offlineImage:async()=>'',getRP:()=>({}),console};
  await vm.runInNewContext(source.slice(start,end)+'\nsaveOfflineBook(99);',ctx);
  assert.equal(saved.length,scenario.want,JSON.stringify({scenario,messages}));
  assert.ok(saved.every(x=>x.owner===(scenario.want===15?scope:'public')));
  assert.ok(saved.every(x=>x.id!=='scheduled'));
 }
 console.log('PASS: offline downloader chooses full or preview access by verified server rights; errors, bans, missing MFA and scheduled chapters fail closed');
}

(async()=>{
 await testOfflineEntitlements();
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  browser=await chromium.launch({headless:true,...(fs.existsSync('/usr/bin/google-chrome')?{executablePath:'/usr/bin/google-chrome'}:{})});
  const context=await browser.newContext();
  const origin='http://127.0.0.1:'+server.address().port;
  const page=await context.newPage();
  await page.goto(origin+'/offline.html');
  await page.evaluate(async()=>{
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    if(!navigator.serviceWorker.controller)await new Promise((ok,fail)=>{
      const timer=setTimeout(()=>fail(new Error('SW control timeout')),15000);
      navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(timer);ok();},{once:true});
    });
  });
  const result=await page.evaluate(async()=>{
   const L=window.OfflineLibrary,uid='11111111-1111-4111-8111-111111111111';
   const pub={id:1,title:'Public fixture',author:'Test',total:1};
   await L.save(L.PUBLIC,pub,{id:'free',title:'Free chapter',rank:0},'FREE <img src=x onerror=alert(1)>');
   localStorage.setItem(L.AUTH,JSON.stringify({user:{id:uid}}));
   const scope=L.beginPrivate(uid),b={id:2,title:'Private fixture',author:'Test',total:3};
   const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=';
   await L.save(scope,b,{id:'two',title:'Chapter 2',rank:1},'PRIVATE SECOND',png);
   await L.setPosition(L.PUBLIC,1,'free',0,4);
   await L.save(scope,b,{id:'one',title:'Chapter 1',rank:0},'PRIVATE FIRST\n\n'+('Long paragraph, keep reading. '.repeat(350))+'\n\nLast paragraph. '+('End of chapter. '.repeat(100)));
   await L.setPosition(scope,2,'two',0);
   const request=r=>new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);});
   const db=await request(indexedDB.open('tarabar-offline-v1',1));
   const record=await request(db.transaction('chapters').objectStore('chapters').get([scope,'2','two']));
   const key=await request(db.transaction('keys').objectStore('keys').get(scope));
   db.close();
   const ch=await L.read(scope,2,'two');return {scope,ids:(await L.chapters(scope,2)).map(c=>c.id),text:ch.text,image:ch.image,plaintext:typeof record.text==='string'||typeof record.image==='string',cipher:record.cipher.byteLength>0,extractable:key.extractable,public:(await L.read(L.PUBLIC,1,'free')).text,unsafeImage:L.safeImage('data:image/svg+xml;base64,PHN2Zz4='),position:(await L.position(L.PUBLIC,1)).para};
  });
  assert.deepEqual(result.ids,['one','two']);assert.equal(result.text,'PRIVATE SECOND');assert.equal(result.plaintext,false);assert.equal(result.cipher,true);assert.equal(result.extractable,false);assert.match(result.public,/FREE/);assert.match(result.image,/^data:image\/png/);assert.equal(result.unsafeImage,'');assert.equal(result.position,4);
  console.log('PASS: encrypted private text, public text, ordering, partial book, non-exportable key');
  const reconciled=await page.evaluate(async()=>{
    const L=window.OfflineLibrary,meta={id:99,title:'Prune fixture',author:'Test',total:3};
    await L.save(L.PUBLIC,meta,{id:'old',title:'Withdrawn',rank:0},'withdrawn');
    await L.save(L.PUBLIC,meta,{id:'keep',title:'Old title',rank:1},'keep');
    await L.reconcileBook(L.PUBLIC,{...meta,title:'New title',preview:true},[{id:'keep',title:'Updated chapter',rank:0}]);
    const rows=await L.chapters(L.PUBLIC,99),book=await L.accessState(L.PUBLIC,99,'keep');
    let blocked=false;try{await L.accessState(L.PUBLIC,99,'old');}catch(_){blocked=true;}
    await L.remove(L.PUBLIC,99);
    return {rows,book,blocked};
  });
  assert.equal(reconciled.rows.length,1);assert.equal(reconciled.rows[0].title,'Updated chapter');assert.equal(reconciled.rows[0].rank,0);assert.equal(reconciled.book.total,1);assert.equal(reconciled.book.preview,true);assert.equal(reconciled.blocked,true);
  console.log('PASS: withdrawn chapters pruned, metadata refreshed, removed chapter cannot reopen');
  await page.reload();
  await page.locator('.book').filter({hasText:'Private fixture'}).getByRole('button',{name:'Продолжить чтение'}).click();
  await page.locator('#text').getByText('PRIVATE SECOND').waitFor();
  await page.locator('#settings-toggle').click();
  await page.locator('#font-tools summary').click();
  await page.locator('#font-catalog .font-item').filter({hasText:'Lora'}).getByRole('button',{name:'Скачать для офлайн'}).click();
  await until(page,()=>document.getElementById('family').value==='font-lora');
  assert.match(await page.locator('#text').evaluate(el=>getComputedStyle(el).fontFamily),/ReaderLocal_font_lora/);
  await page.locator('#font-file').setInputFiles({name:'invalid.ttf',mimeType:'font/ttf',buffer:Buffer.from('not a font')});
  await until(page,()=>document.getElementById('font-status').textContent.includes('не поддерживается'));
  await page.locator('#font-file').setInputFiles(path.join(root,'fonts/PT-Serif.ttf'));
  await until(page,()=>document.getElementById('family').value.startsWith('font-')&&document.getElementById('family').value!=='font-lora');
  assert.equal(await page.evaluate(async()=> (await window.OfflineLibrary.storedFonts()).length),2);
  await page.locator('#family').selectOption('serif');
  await page.locator('#settings-toggle').click();
  await page.locator('#back').click();
  console.log('PASS: downloadable font and local import, invalid font rejected');
  serverOffline=true;
  await context.setOffline(true);
  await page.goto(origin+'/?source=app');
  await page.getByRole('heading',{name:'Офлайн-библиотека'}).waitFor({timeout:15000}).catch(async e=>{console.error('Offline launch URL:',page.url(),'body:',(await page.locator('body').innerText()).slice(0,500));throw e;});
  await page.locator('.book').filter({hasText:'Private fixture'}).getByRole('button',{name:'Продолжить чтение'}).click();
  await page.locator('#text').getByText('PRIVATE SECOND').waitFor();await page.locator('#text img').waitFor();assert.match(await page.locator('#text img').getAttribute('src'),/^data:image\/png/);
  await page.locator('#settings-toggle').click();
  await page.locator('#theme').selectOption('black');
  await page.locator('#family').selectOption('sans');
  await page.locator('#large').click();
  await page.locator('#line').fill('2');
  await page.locator('#line').dispatchEvent('change');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'black');
  assert.equal(await page.locator('#text').evaluate(el=>getComputedStyle(el).fontSize),'21px');
  assert.equal(await page.locator('#text').evaluate(el=>getComputedStyle(el).lineHeight),'42px');
  await page.locator('#family').selectOption('font-lora');
  assert.match(await page.locator('#text').evaluate(el=>getComputedStyle(el).fontFamily),/ReaderLocal_font_lora/);
  await page.locator('#family').selectOption('sans');
  console.log('PASS: saved font usable in cold offline reader');
  await page.locator('#focus').click();
  assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('focus-reading')),true);
  await page.locator('#focus').click();
  await page.getByRole('button',{name:'← Предыдущая'}).click();
  await page.locator('#text').getByText('PRIVATE FIRST').waitFor();
  await until(page,()=>!document.getElementById('search-run').disabled);
  await page.evaluate(()=>{const p=document.querySelectorAll('#text p')[1],r=p.getBoundingClientRect(),w=document.querySelector('.page-viewport');w.scrollTop=r.top-w.getBoundingClientRect().top+w.scrollTop+r.height*.54-w.clientHeight*.25;});
  await until(page,()=>{const keys=Object.keys(localStorage).filter(k=>k.startsWith('offline-pos-v4:'));return keys.some(k=>{const p=JSON.parse(localStorage.getItem(k));return p.id==='one'&&p.para===1&&p.fraction>.45&&p.fraction<.65;});});
  await page.reload();
  await page.locator('#text').getByText('PRIVATE FIRST').waitFor();
  await until(page,()=>{const p=document.querySelectorAll('#text p')[1];if(!p)return false;const w=document.querySelector('.page-viewport'),r=p.getBoundingClientRect(),f=(w.getBoundingClientRect().top+w.clientHeight*.25-r.top)/r.height;return f>.45&&f<.65;});
  console.log('PASS: offline reload restores a point halfway through a long paragraph');
  await page.locator('#settings-toggle').click();
  await page.locator('#mode').selectOption('horizontal');
  await page.locator('#brightness').fill('70');await page.locator('#brightness').dispatchEvent('change');assert.equal(await page.locator('.page-viewport').evaluate(el=>getComputedStyle(el).filter),'brightness(0.7)');
  await page.locator('#weight').fill('600');
  await page.locator('#weight').dispatchEvent('change');
  assert.equal(await page.locator('#text').evaluate(el=>getComputedStyle(el).fontWeight),'600');
  assert.equal(await page.locator('.page-viewport').evaluate(el=>el.classList.contains('is-paged')),true);
  const pagination=page.locator('.page-controls input');
  const pages=Number(await pagination.getAttribute('max'));assert.ok(pages>3);
  await page.locator('#settings-close').click();await page.locator('#nav-toggle').click();
  await page.locator('#calculate-pages').click();
  await until(page,()=>/из \d+ стр\./.test(document.getElementById('book-page-label').textContent));
  const bookPages=Number((await page.locator('#book-page-label').innerText()).match(/из (\d+) стр\./)[1]);assert.ok(bookPages>=pages);
  assert.match(await page.locator('#book-progress-label').innerText(),/сохранённой части/);
  console.log('PASS: book page count is calculated locally for saved chapters');
  await page.locator('#book-page-input').fill(String(bookPages));await page.locator('#book-page-go').click();
  await page.locator('#text').getByText('PRIVATE SECOND').waitFor();
  await until(page,()=>!document.getElementById('book-page-go').disabled);
  await page.locator('#nav-toggle').click();
  await page.locator('#book-page-input').fill('2');await page.locator('#book-page-go').click();
  await page.locator('#text').getByText('PRIVATE FIRST').waitFor();await until(page,()=>!document.getElementById('book-page-go').disabled&&document.querySelector('.page-controls input').value==='2');
  console.log('PASS: global page navigation jumps across chapter boundaries');

  await pagination.fill('2');await pagination.dispatchEvent('input');
  assert.equal(await page.locator('.page-controls span').innerText(),'Стр. 2 / '+pages);
  await page.getByRole('button',{name:'Следующая страница',exact:true}).click();
  assert.equal(await pagination.inputValue(),'3');
  await page.locator('.page-viewport').evaluate(el=>{const start=new Event('touchstart',{bubbles:true});Object.defineProperty(start,'touches',{value:[{clientX:240,clientY:100}]});el.dispatchEvent(start);const end=new Event('touchend',{bubbles:true});Object.defineProperty(end,'changedTouches',{value:[{clientX:140,clientY:100}]});el.dispatchEvent(end);});assert.equal(await pagination.inputValue(),'4');
  await pagination.fill('3');await pagination.dispatchEvent('input');
  await page.getByRole('button',{name:'Предыдущая страница',exact:true}).click();
  assert.equal(await pagination.inputValue(),'2');
  await page.reload();await page.locator('#text').getByText('PRIVATE FIRST').waitFor();
  await until(page,()=>document.querySelector('.page-controls input').value==='2');
  await page.locator('#settings-toggle').click();await page.locator('#mode').selectOption('vertical');
  assert.equal(await page.locator('.page-viewport').evaluate(el=>el.classList.contains('is-paged')),false);
  await page.locator('#settings-close').click();
  console.log('PASS: horizontal pagination, page slider, arrows, font weight, offline reopen and vertical switch');
  await page.evaluate(()=>{const t=document.querySelector('#text p').firstChild,r=document.createRange();r.setStart(t,0);r.setEnd(t,7);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(r);});
  await page.locator('#selection-tools').waitFor();
  await page.locator('.color-picks [data-color=rose]').click();
  await page.locator('#selection-note').fill('Личная заметка <script>test</script>');
  await page.locator('#selection-save').click();
  await page.locator('#text mark[data-annotation-color=rose]').waitFor();
  assert.equal(await page.locator('#text mark[data-annotation-color=rose]').innerText(),'PRIVATE');
  const annotation=await page.evaluate(async scope=>{const L=window.OfflineLibrary,a=(await L.annotations(scope,2))[0];const req=r=>new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);});const db=await req(indexedDB.open('tarabar-offline-v1',1));const rec=await req(db.transaction('keys').objectStore('keys').get(['annotation',scope,'2',a.id]));db.close();return {id:a.id,note:a.note,cipher:rec.cipher.byteLength>0,plaintext:!!rec.data};},result.scope);
  assert.equal(annotation.cipher,true);assert.equal(annotation.plaintext,false);
  await page.reload();await page.locator('#text mark[data-annotation-color=rose]').waitFor();
  await page.locator('#notes-toggle').click();await page.locator('#notes-list').getByText(annotation.note,{exact:true}).waitFor();
  assert.equal(await page.locator('#notes-list script').count(),0);
  await page.locator('#notes-list').getByRole('button',{name:'Показать фрагмент'}).click();await page.locator('.annotation-excerpt').getByText('PRIVATE',{exact:true}).waitFor();

  await page.locator('#notes-close').click();
  console.log('PASS: offline private highlight, note persistence, encrypted record and literal note text');
  await page.locator('#search-toggle').click();await page.locator('#search-query').fill('PRIVATE SECOND');await page.locator('#search-run').click();
  await page.locator('#search-results .search-result').getByText('PRIVATE SECOND',{exact:true}).waitFor();
  await page.locator('#search-results .search-result').click();await page.locator('#text').getByText('PRIVATE SECOND').waitFor();
  assert.equal(await page.locator('#search-results .search-result').count(),0);
  await page.locator('#search-toggle').click();await page.locator('#search-query').fill('PRIVATE');await page.locator('#search-run').click();await page.locator('#search-results .search-result').first().waitFor();
  console.log('PASS: local search works with network disabled and jumps to matching chapter');



  console.log('PASS: cold offline navigation, resume chapter, previous chapter');
  const second=await context.newPage();await second.goto(origin+'/offline.html');
  await second.evaluate(()=>{
    const L=window.OfflineLibrary;localStorage.setItem(L.AUTH,JSON.stringify({user:{id:'22222222-2222-4222-8222-222222222222'}}));L.invalidate('22222222-2222-4222-8222-222222222222');
  });
  await until(page,()=>document.getElementById('reader').hidden&&document.getElementById('text').textContent===''&&document.getElementById('search-results').textContent==='');
  const blocked=await second.evaluate(async scope=>{try{await window.OfflineLibrary.read(scope,2,'one');return false;}catch(_){return true;}},result.scope);
  assert.equal(blocked,true);
  assert.equal(await second.evaluate(async scope=>{try{await window.OfflineLibrary.annotations(scope,2);return false;}catch(_){return true;}},result.scope),true);
  assert.equal(await second.evaluate(async()=>!!(await window.OfflineLibrary.position(window.OfflineLibrary.PUBLIC,1))),false);
  await second.locator('.book').filter({hasText:'Public fixture'}).getByRole('button',{name:'Продолжить чтение'}).click();
  await second.locator('#text').getByText(/FREE <img/).waitFor();
  assert.equal(await second.locator('#text img').count(),0);
  console.log('PASS: cross-tab account switch closes paid reader; public remains; public position is isolated; HTML is literal text; safe image rendered');
  const cached=await second.evaluate(async()=>{const out=[];for(const k of await caches.keys())for(const req of await(await caches.open(k)).keys())out.push(new URL(req.url).pathname);return out;});
  assert.ok(cached.includes('/offline.html'));assert.ok(cached.includes('/reader-guide.pdf'));assert.ok(cached.includes('/reader-guide-dragon.pdf'));assert.ok(!cached.includes('/pay.html'));assert.ok(cached.every(p=>!p.includes('/rest/v1/')));
  console.log('PASS: only static shell cached, no payment or REST responses');
  assert.equal(await second.locator('html').getAttribute('data-theme'),'black');
  serverOffline=false;await context.setOffline(false);
  const live=await context.newPage();await live.goto(origin+'/test-online.html');await live.getByText('Online fixture').waitFor();
  await live.evaluate(()=>{window.prepareOfflineTransition=async()=>{sessionStorage.setItem('test-offline-switch','yes');};});
  serverOffline=true;await context.setOffline(true);
  await live.waitForURL('**/offline.html',{timeout:15000});await live.getByRole('heading',{name:'Офлайн-библиотека'}).waitFor();
  assert.equal(await live.evaluate(()=>sessionStorage.getItem('test-offline-switch')),'yes');
  console.log('PASS: reading preferences persist and active online page switches offline');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});