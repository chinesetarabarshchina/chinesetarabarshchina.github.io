(function(){
'use strict';
const L=window.OfflineLibrary,$=id=>document.getElementById(id);
let active=null,items=[],idx=0,epoch=0,saveTimer,opening=false;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(text,action)=>{const b=node('button',text);b.type='button';b.addEventListener('click',action);return b;};
const status=t=>{$('status').textContent=t||'';};
function reset(){++epoch;clearTimeout(saveTimer);opening=false;active=null;items=[];idx=0;$('reader').hidden=true;$('text').replaceChildren();$('library').hidden=false;}
async function refresh(){reset();const seq=epoch,list=$('books');list.replaceChildren();try{const rows=await L.list();if(seq!==epoch)return;if(!rows.length){list.append(node('p','Пока нет сохранённых книг. Откройте каталог с интернетом и нажмите «Сохранить офлайн».'));return;}for(const b of rows){const row=node('section',null,'book');const c=await L.chapters(b.owner,b.id);if(seq!==epoch)return;const expired=b.owner!==L.PUBLIC&&b.expires<=Date.now();row.append(node('h2',b.title),node('p',b.author),node('p',c.length+' из '+b.total+' гл. · '+(b.preview?'Бесплатный отрывок':b.owner===L.PUBLIC?'Бесплатно':'Личная копия')+(expired?' · Требуется обновление доступа':'')));const open=button('Продолжить чтение',()=>openBook(b).catch(e=>status(e.message)));open.disabled=expired||!c.length;row.append(open,button('Удалить',async()=>{if(confirm('Удалить сохранённые главы с устройства?')){try{await L.remove(b.owner,b.id);await refresh();}catch(e){status(e.message);}}}));if(c.length<b.total||expired){const link=node('a','Обновить / дозагрузить');link.href='/#/book/'+encodeURIComponent(b.id);row.append(link);}list.append(row);}}catch(e){status('Хранилище недоступно: '+e.message);}}
async function openBook(b){const seq=++epoch;const c=await L.chapters(b.owner,b.id),p=await L.position(b.owner,b.id);if(seq!==epoch)return;active=b;items=c;idx=Math.max(0,c.findIndex(ch=>ch.id===p?.id));$('book-title').textContent=b.title;$('selector').replaceChildren(...c.map(ch=>{const o=node('option',ch.title);o.value=ch.id;return o;}));$('library').hidden=true;$('reader').hidden=false;await render(p?.id===c[idx]?.id?p.scroll:0,p?.id===c[idx]?.id?p.para||0:0);}
async function render(scroll=0,para=0){if(!active||!items[idx])return;const seq=++epoch,b=active,id=items[idx].id;clearTimeout(saveTimer);opening=true;try{const chapter=await L.read(b.owner,b.id,id);if(seq!==epoch||active!==b)return;$('chapter-title').textContent=chapter.title;$('selector').value=id;const content=$('text');content.replaceChildren(...chapter.text.split('\n\n').map(t=>t.trim()).filter(Boolean).map(t=>node('p',t)));if(chapter.image){const img=node('img');img.alt='Иллюстрация к главе';img.className='chapter-image';img.src=chapter.image;content.prepend(img);}content.classList.toggle('protected',b.owner!==L.PUBLIC);$('prev').disabled=idx<=0;$('next').disabled=idx>=items.length-1;$('note').textContent=b.owner===L.PUBLIC?'Сохранённая копия':'Личная офлайн-копия · '+(L.identity()?.uid||'').slice(0,8);const p=content.querySelectorAll('p')[para];if(para>0&&p)window.scrollTo(0,Math.max(0,p.getBoundingClientRect().top+window.scrollY-window.innerHeight*.2));else window.scrollTo(0,scroll);}catch(e){if(seq===epoch){$('text').replaceChildren();status(e.message);reset();await refresh();}}finally{if(seq===epoch)opening=false;}}
async function go(i){if(!active||i<0||i>=items.length)return;await saveCurrent();if(!active||!items[i])return;idx=i;await render();await saveCurrent();}
$('back').onclick=async()=>{await saveCurrent();await refresh();};$('prev').onclick=()=>go(idx-1);$('next').onclick=()=>go(idx+1);$('selector').onchange=e=>go(items.findIndex(c=>c.id===e.target.value));
function pref(k,d){try{return localStorage.getItem(k)||d;}catch(_){return d;}}
function setPref(k,v){try{localStorage.setItem(k,v);}catch(_){}}
let size=Math.max(14,Math.min(32,Number(pref('offline-font','20'))||20));function font(){document.documentElement.style.setProperty('--reading-size',size+'px');setPref('offline-font',String(size));}
$('small').onclick=()=>{size=Math.max(14,size-1);font();};$('large').onclick=()=>{size=Math.min(32,size+1);font();};font();
document.documentElement.dataset.theme=pref('offline-theme','light');$('theme').onclick=()=>{const t=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=t;setPref('offline-theme',t);};
function paraIndex(){let i=0;const ps=$('text').querySelectorAll('p');for(let j=0;j<ps.length;j++){if(ps[j].getBoundingClientRect().top<=window.innerHeight*.25)i=j;else break;}return i;}
function saveCurrent(){if(!active||opening||!items[idx])return;return L.setPosition(active.owner,active.id,items[idx].id,window.scrollY,paraIndex()).catch(()=>{});}
window.addEventListener('scroll',()=>{if(!active||opening||!items[idx])return;const b=active,id=items[idx].id;clearTimeout(saveTimer);saveTimer=setTimeout(()=>{if(active===b&&items[idx]?.id===id)L.setPosition(b.owner,b.id,id,window.scrollY,paraIndex()).catch(()=>{});},250);},{passive:true});
window.addEventListener('pagehide',saveCurrent);
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveCurrent();});
function verifyIdentity(){if(active&&active.owner!==L.PUBLIC&&(L.identity()?.scope!==active.owner||active.expires<=Date.now())){reset();status('Личная копия закрыта. Проверьте аккаунт и срок доступа.');refresh();}}
window.addEventListener('storage',e=>{if(e.key===null||e.key===L.MARK||e.key===L.AUTH){verifyIdentity();if(!active)refresh();}});
document.addEventListener('visibilitychange',verifyIdentity);
window.addEventListener('pageshow',verifyIdentity);
setInterval(verifyIdentity,30000);
['copy','cut','contextmenu','dragstart','selectstart'].forEach(ev=>document.addEventListener(ev,e=>{if(e.target.closest?.('#text.protected'))e.preventDefault();}));
window.addEventListener('online',()=>{$('connection').textContent='Интернет доступен · для проверки покупок откройте сайт';});
window.addEventListener('offline',()=>{$('connection').textContent='Без интернета';});
$('connection').textContent=navigator.onLine?'Локальная библиотека':'Без интернета';refresh();
})();