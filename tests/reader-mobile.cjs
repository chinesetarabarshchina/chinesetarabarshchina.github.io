// Real browser mobile regression and guide illustrations. All book/account data are synthetic.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium,webkit,devices}=require('playwright');
const root=path.resolve(__dirname,'..'),out=process.env.GUIDE_OUT||'/tmp/reader-guide-build';
fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.webmanifest':'application/manifest+json','.ttf':'font/ttf','.woff2':'font/woff2','.pdf':'application/pdf'};
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://127.0.0.1'),p=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!p.startsWith(root+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.writeHead(404);res.end();return;}res.setHeader('content-type',mime[path.extname(p)]||'application/octet-stream');fs.createReadStream(p).pipe(res);});
const prose=['Утро над рекой было тихим. Вода отражала светлое небо, а на другом берегу уже просыпался город. Герой остановился у окна и прислушался к далёким голосам.','Он закрыл книгу, положил её на стол и ненадолго задумался. Иногда достаточно одной строчки, чтобы вернуться к давно забытому воспоминанию.','Когда вечерние фонари зажглись, путешественники продолжили путь. Впереди их ждали новые встречи, непростые решения и много удивительных историй.'];
const fixture={id:991,title:'Демонстрационная книга',author:'Пример для руководства',total:3};
const long=Array.from({length:42},(_,i)=>prose[i%3]+' '+prose[(i+1)%3]).join('\n\n');
async function until(page,fn){for(let i=0;i<100;i++){if(await page.evaluate(fn))return;await new Promise(r=>setTimeout(r,80));}throw Error('Mobile reader condition timed out');}
async function shot(page,name){await page.screenshot({path:path.join(out,name+'.jpg'),type:'jpeg',quality:68,animations:'disabled'});}
async function seed(page,origin){await page.goto(origin+'/offline.html');await page.evaluate(async({fixture,long,prose})=>{const L=window.OfflineLibrary;for(let i=0;i<3;i++)await L.save(L.PUBLIC,fixture,{id:'demo-'+i,title:'Глава '+(i+1),rank:i},i===0?long:prose.join('\n\n'));},{fixture,long,prose});await page.reload();await page.getByRole('heading',{name:fixture.title,exact:true}).waitFor();}
async function geometry(page){return page.evaluate(()=>{const w=document.querySelector('#reader>.page-viewport'),r=w.getBoundingClientRect(),t=document.getElementById('reader-bar').getBoundingClientRect(),b=document.querySelector('.page-controls').getBoundingClientRect(),p=document.getElementById('text');const walk=document.createTreeWalker(p,NodeFilter.SHOW_TEXT),range=document.createRange();let n,lines=0,outside=0,last=0;while(n=walk.nextNode()){range.selectNodeContents(n);for(const q of range.getClientRects()){if(q.height<=0||q.width<=0)continue;lines++;if(q.top<r.top-3||q.bottom>r.bottom+3)outside++;last=Math.max(last,q.right-r.left+w.scrollLeft);}}return {paged:w.classList.contains('is-paged'),pages:Number(document.querySelector('.page-controls input').max),height:r.height,overlap:t.bottom>r.top+1||b.top<r.bottom-1,outside,lines,last,scrollWidth:w.scrollWidth,width:w.clientWidth,bodyScroll:document.documentElement.scrollWidth>innerWidth+1,toolbarHeight:t.height};});}
async function check(browser,label,origin,capture){const context=await browser.newContext({...devices['iPhone 12'],viewport:{width:375,height:812},deviceScaleFactor:1,locale:'ru-RU'});const page=await context.newPage();await seed(page,origin);if(capture)await shot(page,'library');await page.getByRole('button',{name:'Продолжить чтение'}).click();await page.locator('#text p').first().waitFor();await page.locator('#settings-toggle').click();const size=await page.locator('.settings-grid').evaluate(g=>{const r=g.getBoundingClientRect();return [...g.querySelectorAll('select,input[type=range],button')].every(e=>{const b=e.getBoundingClientRect();return b.height>=43&&b.left>=r.left-1&&b.right<=r.right+1;});});assert.ok(size,'Offline settings controls must fit and be at least 44px tall');await page.locator('#theme').selectOption('black');await page.locator('#mode').selectOption('horizontal');await page.locator('#settings-close').click();const g=await geometry(page);console.log('MOBILE '+label+' '+JSON.stringify(g));assert.ok(g.paged&&g.pages>3&&g.lines>100&&!g.overlap&&!g.bodyScroll&&g.outside===0&&g.toolbarHeight<56,JSON.stringify(g));await page.getByRole('button',{name:'Следующая страница',exact:true}).click();assert.equal(await page.locator('.page-controls input').inputValue(),'2');
 if(capture){await shot(page,'reader');await page.locator('#settings-toggle').click();await shot(page,'settings');await page.locator('#settings-close').click();await page.locator('#nav-toggle').click();await page.locator('#calculate-pages').click();await until(page,()=>/из \d+ стр\./.test(document.getElementById('book-page-label').textContent));await shot(page,'navigation');await page.locator('#nav-close').click();}
 await page.reload();await page.locator('#text p').first().waitFor();await until(page,()=>document.querySelector('.page-controls input').value==='2');await page.setViewportSize({width:320,height:568});await new Promise(r=>setTimeout(r,200));const g2=await geometry(page);assert.ok(g2.paged&&g2.pages>3&&!g2.overlap&&!g2.bodyScroll&&g2.outside===0,JSON.stringify(g2));await page.setViewportSize({width:812,height:375});await new Promise(r=>setTimeout(r,200));const g3=await geometry(page);assert.ok(g3.paged&&g3.pages>3&&!g3.overlap&&!g3.bodyScroll&&g3.outside===0,JSON.stringify(g3));await page.setViewportSize({width:375,height:812});await new Promise(r=>setTimeout(r,200));await page.locator('#settings-toggle').click();await page.locator('#mode').selectOption('vertical');await page.locator('#theme').selectOption('sepia');await page.locator('#settings-close').click();assert.equal(await page.locator('.page-viewport').evaluate(el=>el.classList.contains('is-paged')),false);
 if(capture){await page.locator('.page-viewport').evaluate(el=>el.scrollTop=0);await page.evaluate(()=>{const t=document.querySelector('#text p').firstChild,r=document.createRange();r.setStart(t,0);r.setEnd(t,45);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(r);});await page.locator('#selection-tools').waitFor();await page.locator('#selection-note').fill('Вернуться к этому фрагменту');await shot(page,'highlight');await page.locator('#selection-save').click();await page.locator('#text mark').first().waitFor();await page.locator('#notes-toggle').click();await shot(page,'notes');await page.locator('#notes-close').click();}
 await context.close();console.log('PASS: '+label+' mobile viewport, complete lines, page turns, resume, rotation, compact controls and vertical fallback');
}
async function siteShots(browser,origin){const ctx=await browser.newContext({...devices['iPhone 12'],viewport:{width:390,height:844},deviceScaleFactor:1,locale:'ru-RU',serviceWorkers:'block'});await ctx.route('**/*',async r=>{const url=new URL(r.request().url());if(url.origin===origin)return r.continue();if(url.pathname.startsWith('/rest/v1/'))return r.fulfill({status:200,contentType:'application/json',body:'[]',headers:{'access-control-allow-origin':'*'}});return r.abort();});const page=await ctx.newPage();await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await until(page,()=>window.__siteAppReady===true);await page.locator('#loading-screen').waitFor({state:'detached',timeout:45000});await page.evaluate(()=>installApp());await page.locator('#install-modal.active').waitFor();await page.locator('#install-modal').evaluate(el=>{el.scrollIntoView({block:'center'});});await new Promise(r=>setTimeout(r,350));await shot(page,'install');await page.evaluate(({fixture})=>{document.getElementById('install-modal').classList.remove('active');_cache.books=[{...fixture,access_enabled:false,genre:'Проза',badge:'Демо',description:'Пример интерфейса для руководства.'}];_cache.chapters=Array.from({length:3},(_,i)=>({id:'demo-'+i,book_id:fixture.id,title:'Глава '+(i+1),rank:i,order:i,text:'',publish_at:null}));_openBookDetailInner(fixture.id);document.getElementById('offline-save-btn').scrollIntoView({block:'center'});},{fixture});await page.locator('#offline-save-btn').waitFor();await page.locator('#offline-save-btn').scrollIntoViewIfNeeded();await new Promise(r=>setTimeout(r,350));await shot(page,'save');await ctx.close();}

async function onlineControls(browser,label,origin){
 const ctx=await browser.newContext({...devices['iPhone 12'],viewport:{width:375,height:812},deviceScaleFactor:1,locale:'ru-RU',serviceWorkers:'block'});
 await ctx.route('**/*',async r=>{const url=new URL(r.request().url());if(url.origin===origin)return r.continue();if(url.pathname.startsWith('/rest/v1/'))return r.fulfill({status:200,contentType:'application/json',body:'[]',headers:{'access-control-allow-origin':'*'}});return r.abort();});
 const page=await ctx.newPage();await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await until(page,()=>window.__siteAppReady===true);await page.locator('#loading-screen').waitFor({state:'detached',timeout:45000});
 await page.evaluate(async({fixture,prose})=>{
  _cache.books=[{...fixture,access_enabled:false,genre:'Проза',badge:'Демо',description:''}];
  _cache.chapters=[{id:'demo-online',book_id:fixture.id,title:'Глава 1',order:0,date:'',publish_at:null}];
  sb.rpc=async(name)=>name==='get_chapter_text'?{data:[{text:prose.join('\n\n'),img:null}],error:null}:{data:null,error:null};
  await openChapter(fixture.id,0);
 },{fixture,prose});
 await page.locator('#chapter-content p[data-p]').first().waitFor();
 await page.evaluate(()=>{const b=_cache.books[0];b.genre='Проза';_cache.books.push({id:992,title:'Похожая новелла',author:b.author,genre:'Проза',access_enabled:false});_cache.chapters.push({id:'related',book_id:992,title:'Глава',order:0,publish_at:null});renderChapterRecommendations(b,0,[{id:'demo-online'}]);});
 await page.locator('#chapter-recommendations').getByText('Похожая новелла',{exact:true}).waitFor();
 await page.locator('.reader-toolbar summary').click();
 for(const width of [375,320,390]){
  await page.setViewportSize({width,height:812});
  for(const theme of ['light','night']){
   await page.evaluate(t=>applyTheme(t),theme);
   const dimensions=await page.locator('.reader-options').evaluate(grid=>{const r=grid.getBoundingClientRect();const controls=[...grid.querySelectorAll('select,input,button')];return {overflow:controls.some(e=>{const b=e.getBoundingClientRect();return b.left<r.left-1||b.right>r.right+1||b.height<43;}),pageOverflow:document.documentElement.scrollWidth>innerWidth+1,labels:[...grid.querySelectorAll('label')].every(e=>getComputedStyle(e).display==='flex'),font:getComputedStyle(grid.querySelector('select')).fontSize};});
   assert.ok(!dimensions.overflow&&!dimensions.pageOverflow&&dimensions.labels&&dimensions.font==='16px',JSON.stringify(dimensions));
  }
 }
 await page.locator('#rs-mode').selectOption('horizontal');await until(page,()=>document.querySelector('#page-chapter .page-viewport').classList.contains('is-paged'));await page.locator('#rs-mode').selectOption('vertical');await until(page,()=>!document.querySelector('#page-chapter .page-viewport').classList.contains('is-paged'));
 const before=await page.locator('#rs-fv').innerText();await page.getByRole('button',{name:'Увеличить шрифт'}).click();assert.notEqual(await page.locator('#rs-fv').innerText(),before);
 await page.locator('.reader-settings-bottom').getByRole('button',{name:'Готово'}).click();
 await page.locator('#online-notes-toggle').click();await page.locator('#online-notes-panel').getByRole('button',{name:'Войти',exact:true}).waitFor();await page.locator('#online-notes-panel').getByRole('button',{name:'Регистрация',exact:true}).waitFor();
 await page.evaluate(()=>{
  currentUser={uid:'11111111-1111-4111-8111-111111111111',role:'user',email:'fixture@example.invalid',nickname:'Fixture'};
  const orig=sb.from.bind(sb);let rows=[];window.__testNotes=()=>rows;
  sb.from=name=>{if(name!=='reader_notes')return orig(name);const ok=data=>Promise.resolve({data,error:null});
   return {select:()=>({eq(){return this;},order(){return this;},limit(){return ok(rows.slice());}}),insert:r=>{rows.push({...r,created_at:new Date().toISOString()});return ok(null);},update:r=>({eq:(key,id)=>{rows=rows.map(x=>x.id===id?{...x,...r}:x);return ok(null);}}),delete:()=>({eq:(key,id)=>{rows=rows.filter(x=>x.id!==id);return ok(null);}})};
  };
  onlineNotesReset();onlineNotesStart('demo-online');
 });
 await page.evaluate(()=>{
  const p=document.querySelector('#chapter-content p[data-p]'),t=p.firstChild,r=document.createRange();r.setStart(t,0);r.setEnd(t,12);const s=window.getSelection();s.removeAllRanges();s.addRange(r);
 });
 await page.getByRole('button',{name:'Выделить / заметка'}).waitFor();
 await page.getByRole('button',{name:'Выделить / заметка'}).click();
 await page.getByRole('textbox',{name:'Текст заметки'}).fill('Личная заметка <script>');
 await page.getByRole('button',{name:'Розовый',exact:true}).click();
 await page.locator('#online-note-editor').getByRole('button',{name:'Сохранить',exact:true}).click();
 await page.locator('#chapter-content mark[data-note-color=rose]').first().waitFor();
 assert.equal(await page.evaluate(()=>window.__testNotes().length),1);
 await page.locator('#online-notes-toggle').click();await page.locator('#online-notes-panel').getByText('Личная заметка <script>',{exact:true}).waitFor();
 assert.equal(await page.locator('#online-notes-panel script').count(),0);
 await page.locator('#online-notes-panel').getByRole('button',{name:'Изменить'}).click();await page.getByRole('textbox',{name:'Текст заметки'}).fill('Изменено');await page.locator('#online-note-editor').getByRole('button',{name:'Сохранить',exact:true}).click();await page.locator('#online-notes-panel').getByText('Изменено',{exact:true}).waitFor();
 page.once('dialog',d=>d.accept());await page.locator('#online-notes-panel').getByRole('button',{name:'Удалить'}).click();await until(page,()=>window.__testNotes().length===0&&!document.querySelector('#chapter-content mark[data-note-color]'));
 // Public works retain selection and ordinary copy, independently of paid-reader protection.
 const freeProtection=await page.evaluate(()=>{
   const c=document.querySelector('#chapter-content'),p=c.querySelector('p[data-p]');
   return {unguarded:!c.classList.contains('copy-guarded'),selectable:!c.classList.contains('protected')&&p.dispatchEvent(new Event('selectstart',{bubbles:true,cancelable:true})),copyAllowed:p.dispatchEvent(new Event('copy',{bubbles:true,cancelable:true}))};
 });
 assert.ok(Object.values(freeProtection).every(Boolean),JSON.stringify(freeProtection));
 assert.equal(await page.evaluate(()=>isExpiredSessionError({code:'refresh_token_not_found'})&&!isExpiredSessionError({code:'network_error'})),true);
 // Paid chapter regression: CSS override cannot expose or select closed-shadow text.
 await page.evaluate(async({fixture,long})=>{_cache.books[0].access_enabled=true;sb.rpc=async(name)=>name==='get_chapter_text'?{data:[{text:long,img:null}],error:null}:{data:null,error:null};await _openChapterInner(fixture.id,0);},{fixture,long});
 await page.locator('#chapter-content.protected p[data-p]').first().waitFor();
 const protectedResult=await page.evaluate(()=>{
  const body=document.querySelector('#chapter-content'),p=body.querySelector('p[data-p]'),ink=paragraphTextRoot(p);
  const css=document.createElement('style');css.textContent='*{user-select:text!important;-webkit-user-select:text!important}';document.head.append(css);
  const result={closed:p.firstElementChild.shadowRoot===null,hidden:body.textContent.trim()==='',text:ink.textContent.length>10,visible:p.getBoundingClientRect().height>0,blocked:(()=>{const cs=getComputedStyle(ink);const standard=cs.getPropertyValue('user-select'),webkit=cs.getPropertyValue('-webkit-user-select');return (standard||webkit)==='none'&&(!webkit||webkit==='none');})(),context:!ink.dispatchEvent(new Event('contextmenu',{bubbles:true,cancelable:true,composed:true})),copy:!ink.dispatchEvent(new Event('copy',{bubbles:true,cancelable:true,composed:true})),select:!ink.dispatchEvent(new Event('selectstart',{bubbles:true,cancelable:true,composed:true}))};css.remove();return result;
 });
 assert.ok(Object.values(protectedResult).every(Boolean),JSON.stringify(protectedResult));
 await page.evaluate(()=>{RS.mode='horizontal';applyRS(true);});
 await until(page,()=>onlinePager.isEnabled()&&onlinePager.total()>1);
 await page.evaluate(()=>{onlinePager.show(0);onlinePager.step(1);});assert.equal(await page.evaluate(()=>onlinePager.current()),2);
 await page.evaluate(()=>{RS.mode='vertical';applyRS(true);showPageRaw('main');});
 assert.equal(await page.locator('#chapter-content p[data-p]').count(),0);
 await page.evaluate(()=>{_cache.books[0].access_enabled=false;});
 console.log('PASS: '+label+' paid reading isolation, CSS override, copy guard, paging and cleanup');
 // Navigation regression: from an account, saved works must not share the forum scroll surface.
 await page.evaluate(({fixture})=>{_cache['saved_'+currentUser.uid]=[{id:fixture.id,title:fixture.title,author:fixture.author}];renderSaved();showPage('profile');renderProfile();},{fixture});
 for(const width of [320,375,390,812]){
  await page.setViewportSize({width,height:812});
  await page.evaluate(()=>{showPage('profile');renderProfile();});
  await page.locator('#profile-saved-btn').click();
  await until(page,()=>{const h=document.querySelector('#page-saved h2').getBoundingClientRect();return document.getElementById('page-saved').classList.contains('active')&&h.top>=-1&&h.bottom<=innerHeight+1;});
  assert.equal(await page.locator('#page-main').isVisible(),false);assert.equal(await page.locator('#sec-forum').isVisible(),false);
  await page.evaluate(()=>{renderWorksGrid();renderBlogPosts();renderSaved();});
  assert.ok(await page.locator('#saved-content').getByText(fixture.title,{exact:true}).isVisible());
 }
 await page.locator('#saved-content').getByRole('button',{name:'Читать →'}).click();await page.locator('#page-book.active').waitFor();
 await page.locator('#book-detail-header').getByRole('button',{name:'← Назад',exact:true}).click();
 await page.locator('#page-saved.active').waitFor();
 await page.evaluate(()=>{showSection('forum');showSection('works');});
 await until(page,()=>{const e=document.getElementById('sec-works');return e.getBoundingClientRect().top>=-2&&e.getBoundingClientRect().top<80;});
 await page.evaluate(()=>{showSection('forum');showSection('saved');});
 await page.locator('#page-saved.active').waitFor();assert.equal(await page.locator('#sec-forum').isVisible(),false);
 // Navigation icon and menu geometry, for both reader and administrator.
 for(const width of [320,375,390,720,812,1440]){
   await page.setViewportSize({width,height:812});
   for(const role of ['user','admin',null]){
    await page.evaluate(role=>{currentUser=role?{uid:'11111111-1111-4111-8111-111111111111',role,email:'fixture@example.invalid',nickname:'Очень длинное имя читателя для проверки'}:null;renderNav();showSection('home');},role);
    const geometry=await page.evaluate(()=>{const mobile=innerWidth<=720,area=document.getElementById(mobile?'nav-auth-mobile':'nav-auth-area'),els=[...area.querySelectorAll('button:not(.theme-option)')].filter(e=>e.getBoundingClientRect().width>0);return {overflow:els.some(e=>{const r=e.getBoundingClientRect();return r.left<-.5||r.right>innerWidth+.5||r.height<43;}),overlap:els.some((e,i)=>els.slice(i+1).some(f=>{const a=e.getBoundingClientRect(),b=f.getBoundingClientRect();return Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;}))};});
    assert.ok(!geometry.overflow&&!geometry.overlap,JSON.stringify({width,role,geometry}));
   }
 }
 await page.setViewportSize({width:375,height:812});
 await page.evaluate(()=>{showPageRaw('main');window.scrollTo(0,0);});
 const beforeMenu=await page.locator('#sec-home').evaluate(e=>e.getBoundingClientRect().top+scrollY);
 await page.locator('#burger-btn').click();await page.locator('#nav-main-links.open').waitFor();
 const afterMenu=await page.locator('#sec-home').evaluate(e=>e.getBoundingClientRect().top+scrollY);assert.ok(Math.abs(beforeMenu-afterMenu)<2,'menu must not shift content');
 await page.locator('#nav-forum').click();await until(page,()=>!_sectionJump&&Math.abs(document.getElementById('sec-forum').getBoundingClientRect().top)<80);
 await page.evaluate(()=>{showSection('home');showSection('blog');showSection('works');});await until(page,()=>!_sectionJump&&Math.abs(document.getElementById('sec-works').getBoundingClientRect().top)<80);
 await page.emulateMedia({reducedMotion:'reduce'});await page.evaluate(()=>showSection('about'));assert.equal(await page.evaluate(()=>!!_sectionJump),false);
 console.log('PASS: '+label+' profile to saved, isolated forum, book back, smooth section navigation, menu stability, icon bounds and reduced motion');
 await page.evaluate(()=>{_cache.books=[{id:2,title:'Старая новелла',author:'Автор',genre:'Проза',access_enabled:false},{id:12,title:'Новая новелла',author:'Автор',genre:'Проза',access_enabled:true},{id:9,title:'Средняя новелла',author:'Автор',genre:'Проза',access_enabled:false}];showSection('works');resetCatalogFilters();});
 assert.deepEqual(await page.locator('#works-grid .work-title').allTextContents(),['Новая новелла','Средняя новелла','Старая новелла']);
 await page.locator('#catalog-access').selectOption('free');
 assert.deepEqual(await page.locator('#works-grid .work-title').allTextContents(),['Средняя новелла','Старая новелла']);
 await page.evaluate(()=>resetCatalogFilters());
 assert.deepEqual(await page.evaluate(()=>_cache.books.map(b=>b.id)),[2,12,9]);
 console.log('PASS: '+label+' catalog newest first, access filter and unchanged source order');
 const normalized=await page.evaluate(()=>({progress:normalizeReaderProgress([null,4,null,2]),saved:normalizeSaved([null,{}, {id:'9',title:'Valid'},{id:-1}])}));
 assert.deepEqual(normalized,{progress:{1:4,3:2},saved:[{id:'9',title:'Valid'}]});
 await page.evaluate(()=>{currentUser={uid:'11111111-1111-4111-8111-111111111111',role:'user',email:'fixture@example.invalid',nickname:'Fixture'};_cache['saved_'+currentUser.uid]=[null,{id:9,title:'Средняя новелла'}];renderNav();showSection('saved');});
 assert.equal(await page.locator('#saved-content .saved-card').count(),1);
 for(const width of [320,375,390,768,1024,1440]){
   await page.setViewportSize({width,height:812});
   for(const name of ['works','blog','about','support','forum','saved']){
    await page.evaluate(name=>showSection(name),name);
    const geom=await page.evaluate(name=>{const el=document.getElementById('sec-'+name),r=el.getBoundingClientRect();return {section:r.width>0&&r.left>=-1&&r.right<=innerWidth+1,overflow:document.documentElement.scrollWidth>innerWidth+1};},name);
    assert.ok(geom.section&&!geom.overflow,JSON.stringify({name,width,geom}));
   }
   await page.evaluate(()=>{showPage('profile');renderProfile();});
   assert.ok(await page.locator('#page-profile').evaluate(e=>e.scrollWidth<=innerWidth+1),'profile horizontal overflow');
 }
 console.log('PASS: '+label+' legacy progress and malformed saved data; six section layouts and profile at six mobile/desktop widths');
 // Purchase dialog geometry: identical subscription columns and aligned price, no actual payment.
 for(const width of [320,360,375,390,768,1440]){
   await page.setViewportSize({width,height:812});
   for(const dark of [false,true]){
    for(const price of [99,263,1234.56,9999]){
     await page.evaluate(({price,dark})=>{document.body.classList.toggle('dark',dark);_cache.books=[{id:991,title:'Тестовая новелла',price,access_enabled:true}];requireBookAccess(991,()=>{});},{price,dark});
     await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
     const g=await page.locator('#access-modal .modal-box').evaluate(box=>{
      const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,cx:r.left+r.width/2,cy:r.top+r.height/2};};
      const price=box.querySelector('.bb-p'),buy=box.querySelector('.bb-b'),a=[...box.querySelectorAll('.tg-action-row>a')],icons=a.map(e=>rect(e.querySelector('.svc-ico'))),buttons=a.map(rect),p=rect(price),b=rect(buy),outer=rect(box),input=rect(box.querySelector('#access-code-input')),submit=rect(box.querySelector('.access-submit'));
      const textRect=e=>{const r=document.createRange();r.selectNodeContents(e);const b=r.getBoundingClientRect();return b.left+b.width/2;};
      return {textCentered:Math.abs(textRect(price)-b.cx)<1.5&&Math.abs(textRect(buy)-b.cx)<1.5,fit:box.scrollWidth<=box.clientWidth+1&&[p,b,input,submit,...buttons].every(r=>r.left>=outer.left-1&&r.right<=outer.right+1),priceFit:price.scrollWidth<=price.clientWidth+1,priceText:price.textContent,priceSingle:getComputedStyle(price).whiteSpace==='nowrap',aligned:p.bottom<=b.top+1&&Math.abs(p.cx-b.cx)<1&&getComputedStyle(price).textAlign==='center'&&box.querySelector('.bb-l').getBoundingClientRect().right<=b.left+1&&getComputedStyle(box.querySelector('.bb-r')).borderTopWidth==='0px',buttonsEqual:Math.abs(buttons[0].width-buttons[1].width)<1&&Math.abs(buttons[0].height-buttons[1].height)<1,iconsCentered:icons.every((r,i)=>Math.abs(r.cx-buttons[i].cx)<1&&Math.abs(r.width-r.height)<1)&&Math.abs(icons[0].top-icons[1].top)<1,formAligned:Math.abs(input.left-submit.left)<1&&Math.abs(input.right-submit.right)<1&&input.height>=44&&submit.height>=44,buyTap:b.height>=44,correctLink:box.querySelector('.btn-stars').getAttribute('href')==='https://t.me/+aiqhiGzleiY0NDQy'};
     });
     assert.ok(g.textCentered&&g.fit&&g.priceFit&&g.priceSingle&&g.aligned&&g.buttonsEqual&&g.iconsCentered&&g.formAligned&&g.buyTap&&g.correctLink&&g.priceText===price.toLocaleString('ru-RU')+' ₽',JSON.stringify({width,dark,price,g}));
     await page.evaluate(()=>closeAccessModal());
    }
   }
 }
 for(const width of [320,375,390,768,1440]){
   await page.setViewportSize({width,height:812});
   const g=await page.locator('.community-grid').evaluate(grid=>{
    const cards=[...grid.querySelectorAll('.community-card')],r=grid.getBoundingClientRect();
    return {links:cards.map(a=>a.href),fit:cards.every(a=>{const b=a.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1&&a.scrollWidth<=a.clientWidth+1;}),images:cards.every(a=>{const i=a.querySelector('img');return i.complete&&i.naturalWidth===80&&i.naturalHeight===80;}),equal:Math.abs(cards[0].getBoundingClientRect().width-cards[1].getBoundingClientRect().width)<1,arrows:cards.every(a=>{const link=a.querySelector('.community-link'),parts=[...link.children],r=parts.map(e=>e.getBoundingClientRect()),card=a.getBoundingClientRect();return Math.abs((r[0].left+r[2].right)/2-(card.left+card.right)/2)<1&&parts.length===3&&parts[0].textContent==='→'&&parts[2].textContent==='←'&&Math.abs(r[0].width-r[2].width)<1&&Math.abs((r[0].right+r[2].left)/2-(r[1].left+r[1].right)/2)<1;})};
   });
   assert.ok(g.fit&&g.images&&g.equal&&g.arrows,JSON.stringify({width,g}));assert.deepEqual(g.links,['https://t.me/Oscalesandink','https://t.me/dragonsmalltalk']);
 }
 console.log('PASS: '+label+' two community cards, local image decoding, links and responsive bounds');
 await page.evaluate(()=>document.body.classList.remove('dark'));
 console.log('PASS: '+label+' access dialog 48 price/theme/viewport combinations; alignment, no clipping, links and touch sizes');
 await ctx.close();console.log('PASS: '+label+' online settings at 320/375/390px, dark/light controls, guest login prompt and account note create/edit/delete');
}

async function guide(browser){let html=fs.readFileSync(path.join(root,'reader-guide.html'),'utf8');html=html.replace(/(<img\b[^>]*data-shot="([^"]+)"[^>]*src=")[^"]*"/g,(_,p,n)=>p+'data:image/jpeg;base64,'+fs.readFileSync(path.join(out,n+'.jpg')).toString('base64')+'"');fs.writeFileSync(path.join(out,'reader-guide.html'),html);const page=await browser.newPage({viewport:{width:794,height:1123}});await page.setContent(html,{waitUntil:'load'});await page.emulateMedia({media:'print'});const bad=await page.evaluate(()=>Array.from(document.images).filter(i=>!i.complete||!i.naturalWidth).length);assert.equal(bad,0);await page.pdf({path:path.join(out,'reader-guide.pdf'),format:'A4',printBackground:true,preferCSSPageSize:true});await page.close();}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let c,w;try{c=await chromium.launch({headless:true,...(fs.existsSync('/usr/bin/google-chrome')?{executablePath:'/usr/bin/google-chrome'}:{})});await check(c,'Chromium',origin,true);w=await webkit.launch({headless:true});await check(w,'WebKit',origin,false);await onlineControls(c,'Chromium',origin);await onlineControls(w,'WebKit',origin);await siteShots(c,origin);await guide(c);console.log('PASS: reader guide generated from real local application screenshots');}finally{if(w)await w.close();if(c)await c.close();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;});
