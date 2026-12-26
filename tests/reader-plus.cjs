// Real Chrome extension test, synthetic text only; no site credentials or real chapters.
const {chromium}=require('playwright');
const http=require('node:http'), fs=require('node:fs'), assert=require('node:assert/strict');
const app=fs.readFileSync('site-app.js','utf8');
const start=app.indexOf('const protectedParagraphs'),end=app.indexOf('// Old unscoped code caches',start);
assert.ok(start>=0&&end>start,'Reader protection fixture not found');
const html='<!doctype html><meta charset=utf-8><style>body{font:24px serif;padding:40px}#chapter-content p{margin:12px 0;user-select:none}#ordinary{user-select:none}</style><img src=/slow.png width=1 height=1 alt=\"\"><p id=ordinary>Ordinary experimental sample.</p><div id=chapter-content class="protected copy-guarded"></div><script>'+app.slice(start,end)+'\nrenderChapterBody(document.getElementById("chapter-content"),"","<p data-p=0>Synthetic protected text for the isolated experiment.</p>",true);</script>';
(async()=>{
 const server=http.createServer((q,r)=>{if(q.url==='/slow.png'){setTimeout(()=>{r.writeHead(200,{'Content-Type':'image/png'});r.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'))},1500);return;}r.writeHead(200,{'Content-Type':'text/html'});r.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port,dir=process.env.EXTENSION_DIR;
 assert.ok(dir);
 let ctx;
 try{
  ctx=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,ignoreDefaultArgs:['--disable-extensions'],args:['--disable-extensions-except='+dir,'--load-extension='+dir,'--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  await ctx.route(/^https?:\/\//,r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
  const manifest=JSON.parse(fs.readFileSync(dir+'/manifest.json','utf8'));
  console.log('Package manifest:',JSON.stringify({name:manifest.name,version:manifest.version,manifest_version:manifest.manifest_version,action:manifest.action||manifest.browser_action||null}));
  // First try the extension's normal default behaviour. Do not modify the content script or fake activation.
  const p=await ctx.newPage();p.on('pageerror',e=>console.log('fixture error:',e.message));await p.goto(url,{waitUntil:'load'});
  try{await p.waitForFunction(()=>getComputedStyle(document.querySelector('#ordinary')).userSelect==='text',null,{timeout:15000});}catch(e){console.log('Activation diagnostic',await p.evaluate(()=>({origin:location.origin,ready:document.readyState,extensionRoot:!!document.querySelector('[id^=extension-]'),select:getComputedStyle(document.querySelector('#ordinary')).userSelect,styles:document.querySelectorAll('style').length})));throw e;}
  const result=await p.evaluate(()=>{let para=document.querySelector('#chapter-content p'),ink=paragraphTextRoot(para);return {extension_active:getComputedStyle(document.querySelector('#ordinary')).userSelect==='text',closed:para.firstElementChild.shadowRoot===null,protected_selection:getComputedStyle(ink).userSelect,visible:ink.getBoundingClientRect().width>0,ordinary_dom_contains_protected:document.querySelector('#chapter-content').textContent.includes('Synthetic')}});
  assert.equal(result.extension_active,true);assert.equal(result.closed,true);assert.equal(result.protected_selection,'none');assert.equal(result.visible,true);assert.equal(result.ordinary_dom_contains_protected,false);
  const drag=async(selector)=>{const bbox=await p.locator(selector).boundingBox();await p.mouse.move(bbox.x+2,bbox.y+bbox.height/2);await p.mouse.down();await p.mouse.move(bbox.x+bbox.width-5,bbox.y+bbox.height/2,{steps:10});await p.mouse.up();return p.evaluate(()=>window.getSelection().toString().length);};
  result.normal_selection_length=await drag('#ordinary');assert.ok(result.normal_selection_length>0,'Extension did not enable selecting ordinary locked text');
  await p.evaluate(()=>window.getSelection().removeAllRanges());
  result.protected_selection_length=await drag('#chapter-content p');assert.equal(result.protected_selection_length,0,'Protected passage became selectable');
  console.log('PASS: actual Allow Copy + (default activation), '+JSON.stringify(result));
 }finally{await ctx?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
