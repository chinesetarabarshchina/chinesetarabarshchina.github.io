(function(){
'use strict';
const L=window.OfflineLibrary,$=id=>document.getElementById(id);
let active=null,items=[],idx=0,epoch=0,saveTimer,opening=false,changing=false,activeUid=null;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(text,action)=>{const b=node('button',text);b.type='button';b.addEventListener('click',action);return b;};
const status=t=>{$('status').textContent=t||'';};
const pager=window.ReaderPager.attach($('text'),{onChange:()=>{updateProgress();saveCurrent();},onEdge:d=>go(idx+d)});
function reset(){++epoch;clearTimeout(saveTimer);opening=false;pager.mode(false);active=null;activeUid=null;items=[];idx=0;document.documentElement.classList.remove('focus-reading');$('focus').setAttribute('aria-pressed','false');$('focus').textContent='На весь экран';$('settings').hidden=true;$('settings-toggle').setAttribute('aria-expanded','false');$('reader').hidden=true;$('text').replaceChildren();$('library').hidden=false;}
async function refresh(){reset();const seq=epoch,list=$('books');list.replaceChildren();try{const all=await L.list(),complete=new Set();for(const p of all){if(p.owner!==L.PUBLIC&&p.expires>Date.now()&&p.total>0&&(await L.chapters(p.owner,p.id)).length>=p.total)complete.add(p.id);}const rows=all.filter(b=>!(b.owner===L.PUBLIC&&b.preview&&complete.has(b.id)));if(seq!==epoch)return;if(!rows.length){list.append(node('p','Пока нет сохранённых книг. Откройте каталог с интернетом и нажмите «Сохранить офлайн».'));return;}for(const b of rows){const row=node('section',null,'book');const c=await L.chapters(b.owner,b.id);if(seq!==epoch)return;const expired=b.owner!==L.PUBLIC&&b.expires<=Date.now();const pos=await L.position(b.owner,b.id);if(seq!==epoch)return;row.append(node('h2',b.title),node('p',b.author),node('p',c.length+' из '+b.total+' гл. · '+(b.preview?'Бесплатный отрывок':b.owner===L.PUBLIC?'Бесплатно':'Личная копия')+(expired?' · Требуется обновление доступа':'')));const last=c.find(ch=>ch.id===pos?.id);if(last)row.append(node('p','Последнее место: '+last.title,'last-position'));const open=button('Продолжить чтение',()=>openBook(b).catch(e=>status(e.message)));open.disabled=expired||!c.length;row.append(open,button('Удалить',async()=>{if(confirm('Удалить сохранённые главы с устройства?')){try{await L.remove(b.owner,b.id);await refresh();}catch(e){status(e.message);}}}));if(c.length<b.total||expired){const link=node('a','Обновить / дозагрузить');link.href='/#/book/'+encodeURIComponent(b.id);row.append(link);}list.append(row);}}catch(e){status('Хранилище недоступно: '+e.message);}}
async function openBook(b){const seq=++epoch;const c=await L.chapters(b.owner,b.id),p=await L.position(b.owner,b.id);if(seq!==epoch)return;active=b;activeUid=L.sessionUid();items=c;try{history.replaceState(null,'','/offline.html#read='+encodeURIComponent(b.id));}catch(_){}idx=Math.max(0,c.findIndex(ch=>ch.id===p?.id));$('book-title').textContent=b.title;$('selector').replaceChildren(...c.map(ch=>{const o=node('option',ch.title);o.value=ch.id;return o;}));$('library').hidden=true;$('reader').hidden=false;const saved=p?.id===c[idx]?.id?p:null;await render(saved?.scroll||0,saved?.para||0,saved?.fraction);}
async function render(scroll=0,para=0,fraction){if(!active||!items[idx])return;const seq=++epoch,b=active,id=items[idx].id;clearTimeout(saveTimer);opening=true;try{const chapter=await L.read(b.owner,b.id,id);if(seq!==epoch||active!==b)return;$('chapter-title').textContent=chapter.title;$('selector').value=id;const content=$('text');content.replaceChildren(...chapter.text.split('\n\n').map(t=>t.trim()).filter(Boolean).map(t=>node('p',t)));if(chapter.image){const img=node('img');img.alt='Иллюстрация к главе';img.className='chapter-image';img.src=chapter.image;content.prepend(img);}content.classList.toggle('protected',b.owner!==L.PUBLIC);$('prev').disabled=idx<=0;$('next').disabled=idx>=items.length-1;$('note').textContent=b.owner===L.PUBLIC?'Сохранённая копия':'Личная офлайн-копия · '+(L.identity()?.uid||'').slice(0,8);if(chapter.image){const img=content.querySelector('img');if(img&&!img.complete)await Promise.race([new Promise(r=>{img.addEventListener('load',r,{once:true});img.addEventListener('error',r,{once:true});}),new Promise(r=>setTimeout(r,350))]);}if(seq!==epoch||active!==b)return;pager.mode(settings.mode==='horizontal',{para,fraction});restoreAnchor(para,fraction,scroll);await new Promise(r=>requestAnimationFrame(r));updateProgress();}catch(e){if(seq===epoch){$('text').replaceChildren();status(e.message);reset();await refresh();}}finally{if(seq===epoch)opening=false;}}
async function go(i){if(changing||opening||!active||i<0||i>=items.length)return;changing=true;try{const b=active;await saveCurrent();if(active!==b||!items[i])return;idx=i;await render();await saveCurrent();}finally{changing=false;}}
$('back').onclick=async()=>{await saveCurrent();try{history.replaceState(null,'','/offline.html');}catch(_){}await refresh();};$('prev').onclick=()=>go(idx-1);$('next').onclick=()=>go(idx+1);$('selector').onchange=e=>go(items.findIndex(c=>c.id===e.target.value));
function pref(k,d){try{return localStorage.getItem(k)||d;}catch(_){return d;}}
function setPref(k,v){try{localStorage.setItem(k,v);}catch(_){}}
const defaults={size:20,line:1.75,margin:20,paragraph:1,family:'serif',alignment:'left',theme:'sepia',width:'780',mode:'vertical',weight:400,brightness:100};
const families={serif:'Georgia,"Times New Roman",serif',sans:'Arial,Helvetica,sans-serif',system:'system-ui,Roboto,sans-serif',times:'"Times New Roman",serif',verdana:'Verdana,sans-serif',mono:'monospace'};
const clamp=(v,d,min,max)=>Number.isFinite(Number(v))?Math.max(min,Math.min(max,Number(v))):d;
let settings={...defaults};try{Object.assign(settings,JSON.parse(pref('offline-reader-settings-v3','{}')));}catch(_){}
function applySettings(preserve=false){
 const anchor=preserve&&active?readAnchor():null;
 settings.size=clamp(settings.size,20,12,74);settings.line=clamp(settings.line,1.75,1,2.6);settings.margin=clamp(settings.margin,20,0,48);settings.paragraph=clamp(settings.paragraph,1,.4,1.6);
 if(!Object.prototype.hasOwnProperty.call(families,settings.family))settings.family='serif';
 settings.weight=clamp(settings.weight,400,400,700);settings.brightness=clamp(settings.brightness,100,50,100);if(!['vertical','horizontal'].includes(settings.mode))settings.mode='vertical';
 if(!['left','justify','right'].includes(settings.alignment))settings.alignment='left';
 if(!['light','sepia','dark','black'].includes(settings.theme))settings.theme='sepia';
 if(!['640','780','1000'].includes(String(settings.width)))settings.width='780';
 const root=document.documentElement;
 for(const [k,v] of Object.entries({'--reading-size':settings.size+'px','--reading-line':settings.line,'--reading-margin':settings.margin+'px','--reading-paragraph':settings.paragraph+'em','--reading-family':families[settings.family],'--reading-align':settings.alignment,'--reading-width':settings.width+'px','--reading-weight':settings.weight,'--reading-brightness':settings.brightness/100}))root.style.setProperty(k,v);
 root.dataset.theme=settings.theme;
 for(const k of ['line','margin','paragraph','family','alignment','theme','width','mode','weight','brightness'])$(k).value=String(settings[k]);
 $('brightness-label').textContent=settings.brightness+'%';$('weight-label').textContent=String(settings.weight);$('size-label').textContent=settings.size+' px';$('line-label').textContent=String(settings.line);$('margin-label').textContent=settings.margin+' px';
 setPref('offline-reader-settings-v3',JSON.stringify(settings));
 if(anchor!==null){pager.mode(settings.mode==='horizontal',anchor);restoreAnchor(anchor.para,anchor.fraction,0);updateProgress();saveCurrent();}
}
$('small').onclick=()=>{settings.size--;applySettings(true);};$('large').onclick=()=>{settings.size++;applySettings(true);};
for(const k of ['line','margin','paragraph','family','alignment','theme','width','mode','weight','brightness'])$(k).addEventListener('change',()=>{settings[k]=['line','margin','paragraph','weight','brightness'].includes(k)?Number($(k).value):$(k).value;applySettings(true);});
$('reset-settings').onclick=()=>{settings={...defaults};applySettings(true);};
$('settings-toggle').onclick=()=>{const p=$('settings');p.hidden=!p.hidden;$('settings-toggle').setAttribute('aria-expanded',String(!p.hidden));};
$('focus').onclick=()=>{const a=active?readAnchor():null;const on=document.documentElement.classList.toggle('focus-reading');$('focus').setAttribute('aria-pressed',String(on));$('focus').textContent=on?'Вернуть меню':'На весь экран';if(a){restoreAnchor(a.para,a.fraction,0);saveCurrent();}};
function updateProgress(){if(pager.isEnabled()){$('progress').value=pager.progress();$('progress-label').textContent=pager.current()+' / '+pager.total()+' стр.';return;}const a=$('text');const h=Math.max(1,a.offsetHeight-window.innerHeight*.65),v=Math.max(0,Math.min(100,Math.round((window.scrollY-a.offsetTop+window.innerHeight*.25)/h*100)));$('progress').value=v;$('progress-label').textContent=v+'%';}
window.addEventListener('scroll',updateProgress,{passive:true});
applySettings();
function readAnchor(){if(pager.isEnabled())return pager.anchor();let i=0;const ps=$('text').querySelectorAll('p'),line=window.innerHeight*.25;for(let j=0;j<ps.length;j++){if(ps[j].getBoundingClientRect().top<=line)i=j;else break;}const r=ps[i]?.getBoundingClientRect();return {para:i,fraction:r&&r.height>0?Math.max(0,Math.min(.99,(line-r.top)/r.height)):0};}
function restoreAnchor(para,fraction,scroll){if(pager.isEnabled()){pager.restore(para,fraction);return;}const p=$('text').querySelectorAll('p')[para];if(p&&(para>0||Number(fraction)>0)){const r=p.getBoundingClientRect();window.scrollTo(0,Math.max(0,r.top+window.scrollY+r.height*Math.max(0,Math.min(.99,Number(fraction)||0))-window.innerHeight*.25));}else window.scrollTo(0,scroll||0);}
function saveCurrent(){if(!active||opening||!items[idx]||L.sessionUid()!==activeUid)return;const a=readAnchor();return L.setPosition(active.owner,active.id,items[idx].id,window.scrollY,a.para,a.fraction).catch(()=>{});}
window.addEventListener('scroll',()=>{if(!active||opening||!items[idx]||pager.isEnabled())return;saveCurrent();},{passive:true});
window.addEventListener('pagehide',saveCurrent);
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveCurrent();});
function verifyIdentity(){if(active&&(L.sessionUid()!==activeUid||(active.owner!==L.PUBLIC&&(L.identity()?.scope!==active.owner||active.expires<=Date.now())))){reset();status('Личная копия закрыта. Проверьте аккаунт и срок доступа.');refresh();}}
window.addEventListener('storage',e=>{if(e.key===null||e.key===L.MARK||e.key===L.AUTH){verifyIdentity();if(!active)refresh();}});
document.addEventListener('visibilitychange',verifyIdentity);
window.addEventListener('pageshow',verifyIdentity);
setInterval(verifyIdentity,30000);
['copy','cut','contextmenu','dragstart','selectstart'].forEach(ev=>document.addEventListener(ev,e=>{if(e.target.closest?.('#text.protected'))e.preventDefault();}));
window.addEventListener('online',()=>{$('connection').textContent='Интернет доступен · откройте сайт для синхронизации';});
window.addEventListener('offline',()=>{$('connection').textContent='Без интернета';});
$('connection').textContent=navigator.onLine?'Локальная библиотека':'Без интернета';
(async()=>{await refresh();try{const raw=sessionStorage.getItem('offline-handoff-v3');sessionStorage.removeItem('offline-handoff-v3');const h=raw?JSON.parse(raw):null;if(h&&h.uid!==L.sessionUid())return;const book=h?.book||new URLSearchParams(location.hash.slice(1)).get('read');if(!book)return;const books=(await L.list()).filter(b=>b.id===book&&(!h||b.owner===h.owner)&&(!b.expires||b.expires>Date.now())).sort((a,b)=>Number(b.owner!==L.PUBLIC)-Number(a.owner!==L.PUBLIC));if(books[0])await openBook(books[0]);}catch(_){} })();
})();