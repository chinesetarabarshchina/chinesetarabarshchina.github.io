// Real Chrome extension test, synthetic text only; no site credentials or real chapters.
const puppeteer=require('puppeteer');
const http=require('node:http'), fs=require('node:fs'), assert=require('node:assert/strict');
const app=fs.readFileSync('site-app.js','utf8');
const start=app.indexOf('const protectedParagraphs'),end=app.indexOf('// Old unscoped code caches',start);
assert.ok(start>=0&&end>start,'Reader protection fixture not found');
const html='<!doctype html><meta charset=utf-8><style>body{font:24px serif;padding:40px}#chapter-content p{margin:12px 0;user-select:none}#ordinary{user-select:none}</style><img src=/slow.png width=1 height=1 alt=\"\"><p id=ordinary>Ordinary experimental sample.</p><div id=chapter-content class="protected copy-guarded"></div><script>'+app.slice(start,end)+'\nrenderChapterBody(document.getElementById("chapter-content"),"","<p data-p=0>Synthetic protected text for the isolated experiment.</p>",true);</script>';
(async()=>{
 const server=http.createServer((q,r)=>{if(q.url==='/slow.png'){setTimeout(()=>{r.writeHead(200,{'Content-Type':'image/png'});r.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'))},1500);return;}r.writeHead(200,{'Content-Type':'text/html'});r.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://reader-fixture.test:'+server.address().port,dir=process.env.EXTENSION_DIR;
 assert.ok(dir);
 let browser;
 try{
  browser=await puppeteer.launch({headless:false,protocolTimeout:20000,timeout:20000,enableExtensions:true,pipe:true,args:['--no-sandbox','--disable-dev-shm-usage','--host-resolver-rules=MAP reader-fixture.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  console.log('Browser launched; installing CRX contents');
  const installed=await browser.installExtension(dir);
  console.log('Extension installed');
  const extension=typeof installed==='string'?(await browser.extensions()).get(installed):installed;
  assert.ok(extension&&typeof extension.triggerAction==='function');
  assert.equal(extension.version,'4.3.13');
  const p=await browser.newPage();await p.bringToFront();await p.setViewport({width:1000,height:700});
  await p.setRequestInterception(true);
  p.on('request',r=>{if(r.isInterceptResolutionHandled())return;new URL(r.url()).origin===url?r.continue():r.abort();});
  p.on('pageerror',e=>console.log('fixture error:',e.message));await p.goto(url,{waitUntil:'load',timeout:15000});console.log('Fixture ready');
  const drag=async(selector)=>{const bbox=await (await p.$(selector)).boundingBox();await p.mouse.move(bbox.x+2,bbox.y+bbox.height/2);await p.mouse.down();await p.mouse.move(bbox.x+bbox.width-5,bbox.y+bbox.height/2,{steps:1});await p.mouse.up();return p.evaluate(()=>window.getSelection().toString().length);};
  assert.equal(await p.$eval('#ordinary',e=>getComputedStyle(e).userSelect),'none','Ordinary sample was not initially restricted');
  await p.evaluate(()=>window.getSelection().removeAllRanges());
  console.log('Triggering real toolbar action');await extension.triggerAction(p);console.log('Toolbar action completed');
  await p.reload({waitUntil:'load',timeout:15000});
  console.log('Reloaded test domain; selection style:',await p.$eval('#ordinary',e=>getComputedStyle(e).userSelect));
  await p.waitForFunction(()=>getComputedStyle(document.querySelector('#ordinary')).userSelect!=='none',{timeout:15000});
  console.log('Ordinary selection restriction lifted by extension');
  const length=await drag('#ordinary');
  console.log('Normal drag selection length:',length);
  assert.ok(length>0,'Actual toolbar action did not enable selecting ordinary locked text');
  const result=await p.evaluate(()=>{let para=document.querySelector('#chapter-content p'),ink=paragraphTextRoot(para);return {ordinary_selection:getComputedStyle(document.querySelector('#ordinary')).userSelect,closed:para.firstElementChild.shadowRoot===null,protected_selection:getComputedStyle(ink).userSelect,visible:ink.getBoundingClientRect().width>0,ordinary_dom_contains_protected:document.querySelector('#chapter-content').textContent.includes('Synthetic')}});
  assert.equal(result.closed,true);assert.equal(result.protected_selection,'none');assert.equal(result.visible,true);assert.equal(result.ordinary_dom_contains_protected,false);
  result.normal_selection_length=length;
  await p.evaluate(()=>window.getSelection().removeAllRanges());
  result.protected_selection_length=await drag('#chapter-content p');assert.equal(result.protected_selection_length,0,'Protected passage became selectable');
  console.log('PASS: actual Allow Copy + 4.3.13 after toolbar action, '+JSON.stringify(result));
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
