(function(){
'use strict';
const L=window.OfflineLibrary,$=id=>document.getElementById(id);
let active=null,items=[],idx=0,epoch=0,saveTimer,opening=false,changing=false,activeUid=null;
let marks=[],selectionRanges=null,selectionColor='gold',noteBusy=false,pageJob=0,pageCounts=null,measuring=false,searchJob=0,pageJumping=false;const loadedFonts=new Map();
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const button=(text,action)=>{const b=node('button',text);b.type='button';b.addEventListener('click',action);return b;};
const status=t=>{$('status').textContent=t||'';};
const root=document.documentElement,viewport=()=>$('text').parentElement;
const drawerIds=['settings','nav-panel','notes-panel','search-panel'];
function closeDrawers(except){for(const id of drawerIds){if(id===except)continue;$(id).hidden=true;const b=$(id==='settings'?'settings-toggle':id==='nav-panel'?'nav-toggle':id==='notes-panel'?'notes-toggle':'search-toggle');b.setAttribute('aria-expanded','false');}if(except!=='search-panel')closeSearch();}
function toggleDrawer(id,trigger){const on=$(id).hidden;closeDrawers(on?id:null);$(id).hidden=!on;$(trigger).setAttribute('aria-expanded',String(on));return on;}
function setReadingMode(horizontal,a){root.classList.toggle('reader-horizontal',horizontal);pager.mode(horizontal,a);if(horizontal&&!pager.validLayout()){root.classList.remove('reader-horizontal');pager.mode(false);settings.mode='vertical';$('mode').value='vertical';setPref('offline-reader-settings-v3',JSON.stringify(settings));status('Постраничный режим не поместил весь текст. Включена безопасная прокрутка.');}if(pager.isEnabled())viewport().scrollTop=0;}
const pager=window.ReaderPager.attach($('text'),{onChange:()=>{updateProgress();saveCurrent();},onEdge:async d=>{const b=active,i=idx+d;if(!b||i<0||i>=items.length||opening||changing)return;await go(i);if(active===b&&idx===i&&pager.isEnabled()&&d<0){pager.show(pager.total()-1);await saveCurrent();}}});
function reset(){++epoch;closeDrawers();root.classList.remove('reader-open','reader-horizontal');$('book-page-nav').hidden=true;++pageJob;pageCounts=null;measuring=false;marks=[];clearSelection();$('notes-panel').hidden=true;$('notes-list').replaceChildren();$('notes-toggle').setAttribute('aria-expanded','false');$('book-page-label').textContent='';$('calculate-pages').disabled=false;clearTimeout(saveTimer);opening=false;active=null;activeUid=null;items=[];idx=0;pager.mode(false);document.documentElement.classList.remove('focus-reading');$('focus').setAttribute('aria-pressed','false');$('focus').setAttribute('aria-label','На весь экран');$('focus').title='На весь экран';$('settings').hidden=true;$('settings-toggle').setAttribute('aria-expanded','false');$('reader').hidden=true;$('text').replaceChildren();$('library').hidden=false;}
async function refresh(){reset();const seq=epoch,uid=L.sessionUid(),list=$('books');const stale=()=>{if(seq!==epoch)return true;if(L.sessionUid()!==uid){refresh();return true;}return false;};list.replaceChildren();try{const rows=await L.list();if(stale())return;if(!rows.length){list.append(node('p','Пока нет сохранённых книг. Откройте каталог с интернетом и нажмите «Сохранить офлайн».'));return;}const cards=[],complete=new Set();for(const b of rows){if(stale())return;const row=node('section',null,'book');const c=await L.chapters(b.owner,b.id);if(stale())return;const expired=b.owner!==L.PUBLIC&&b.expires<=Date.now();const pos=await L.position(b.owner,b.id);if(stale())return;row.append(node('h2',b.title),node('p',b.author),node('p',c.length+' из '+b.total+' гл. · '+(b.preview?'Бесплатный отрывок':b.owner===L.PUBLIC?'Бесплатно':'Личная копия')+(expired?' · Требуется обновление доступа':'')));const last=c.find(ch=>ch.id===pos?.id);if(last)row.append(node('p','Последнее место: '+last.title,'last-position'));const open=button('Продолжить чтение',()=>openBook(b).catch(e=>status(e.message)));open.disabled=expired||!c.length;row.append(open,button('Удалить',async()=>{if(confirm('Удалить сохранённые главы с устройства?')){try{await L.remove(b.owner,b.id);await refresh();}catch(e){status(e.message);}}}));if(c.length<b.total||expired){const link=node('a','Обновить / дозагрузить');link.href='/#/book/'+encodeURIComponent(b.id);row.append(link);}cards.push({b,row});if(b.owner!==L.PUBLIC&&!expired&&b.total>0&&c.length>=b.total)complete.add(b.id);}if(stale())return;for(const {b,row} of cards){if(!(b.owner===L.PUBLIC&&b.preview&&complete.has(b.id)))list.append(row);}}catch(e){if(!stale())status('Хранилище недоступно: '+e.message);}}
async function openBook(b){const seq=++epoch;const uid=L.sessionUid(),c=await L.chapters(b.owner,b.id),p=await L.position(b.owner,b.id);if(seq!==epoch||L.sessionUid()!==uid)return;active=b;activeUid=uid;marks=[];pageCounts=null;++pageJob;measuring=false;$('calculate-pages').disabled=false;items=c;try{history.replaceState(null,'','/offline.html#read='+encodeURIComponent(b.id));}catch(_){}idx=Math.max(0,c.findIndex(ch=>ch.id===p?.id));$('book-title').textContent=b.title;$('selector').replaceChildren(...c.map(ch=>{const o=node('option',ch.title);o.value=ch.id;return o;}));$('library').hidden=true;$('reader').hidden=false;root.classList.add('reader-open');const saved=p?.id===c[idx]?.id?p:null;await render(saved?.scroll||0,saved?.para||0,saved?.fraction);}
async function render(scroll=0,para=0,fraction){if(!active||!items[idx])return;const seq=++epoch,b=active,id=items[idx].id;clearTimeout(saveTimer);opening=true;$('search-run').disabled=true;try{clearSelection();const chapter=await L.read(b.owner,b.id,id);if(seq!==epoch||active!==b||L.sessionUid()!==activeUid)return;$('chapter-title').textContent=chapter.title;$('selector').value=id;const content=$('text');fillChapter(content,chapter);try{const next=await L.annotations(b.owner,b.id);if(seq!==epoch||active!==b||L.sessionUid()!==activeUid)return;marks=next;}catch(e){if(seq!==epoch||active!==b||L.sessionUid()!==activeUid)return;marks=[];status('Не удалось загрузить заметки.');}paintMarks();showNotes();content.classList.toggle('protected',b.owner!==L.PUBLIC);$('prev').disabled=idx<=0;$('next').disabled=idx>=items.length-1;$('note').textContent=b.owner===L.PUBLIC?'Сохранённая копия':'Личная офлайн-копия · '+(L.identity()?.uid||'').slice(0,8);if(chapter.image){const img=content.querySelector('img');if(img&&!img.complete)await Promise.race([new Promise(r=>{img.addEventListener('load',r,{once:true});img.addEventListener('error',r,{once:true});}),new Promise(r=>setTimeout(r,350))]);}if(seq!==epoch||active!==b||L.sessionUid()!==activeUid||(b.owner!==L.PUBLIC&&L.identity()?.scope!==b.owner))return;setReadingMode(settings.mode==='horizontal',{para,fraction});restoreAnchor(para,fraction,scroll);await new Promise(r=>requestAnimationFrame(r));updateProgress();}catch(e){if(seq===epoch){$('text').replaceChildren();status(e.message);reset();await refresh();}}finally{if(seq===epoch){opening=false;$('search-run').disabled=false;}}}
async function go(i){if(changing||opening||!active||i<0||i>=items.length)return;changing=true;try{const b=active;await saveCurrent();if(active!==b||!items[i])return;idx=i;await render();await saveCurrent();}finally{changing=false;}}
$('back').onclick=async()=>{await saveCurrent();try{history.replaceState(null,'','/offline.html');}catch(_){}await refresh();};$('prev').onclick=()=>go(idx-1);$('next').onclick=()=>go(idx+1);$('selector').onchange=e=>{const i=items.findIndex(c=>c.id===e.target.value);closeDrawers();go(i);};
function pref(k,d){try{return localStorage.getItem(k)||d;}catch(_){return d;}}
function setPref(k,v){try{localStorage.setItem(k,v);}catch(_){}}
const defaults={size:20,line:1.75,margin:20,paragraph:1,family:'serif',alignment:'left',theme:'sepia',width:'780',mode:'vertical',weight:400,brightness:100};
const families={serif:'Georgia,"Times New Roman",serif',sans:'Arial,Helvetica,sans-serif',system:'system-ui,Roboto,sans-serif',times:'"Times New Roman",serif',verdana:'Verdana,sans-serif',mono:'monospace'};
const clamp=(v,d,min,max)=>Number.isFinite(Number(v))?Math.max(min,Math.min(max,Number(v))):d;
let settings={...defaults};try{Object.assign(settings,JSON.parse(pref('offline-reader-settings-v3','{}')));}catch(_){}
function applySettings(preserve=false){
 const anchor=preserve&&active?readAnchor():null;
 if(preserve){$('book-page-nav').hidden=true;++pageJob;pageCounts=null;measuring=false;$('calculate-pages').disabled=false;$('book-page-label').textContent='';}
 settings.size=clamp(settings.size,20,12,74);settings.line=clamp(settings.line,1.75,1,2.6);settings.margin=clamp(settings.margin,20,0,48);settings.paragraph=clamp(settings.paragraph,1,.4,1.6);
 if(!Object.prototype.hasOwnProperty.call(families,settings.family))settings.family='serif';
 settings.weight=clamp(settings.weight,400,400,700);settings.brightness=clamp(settings.brightness,100,50,100);if(!['vertical','horizontal'].includes(settings.mode))settings.mode='vertical';
 if(!['left','justify','right'].includes(settings.alignment))settings.alignment='left';
 if(!['light','sepia','dark','black'].includes(settings.theme))settings.theme='sepia';
 if(!['640','780','1000'].includes(String(settings.width)))settings.width='780';
 const root=document.documentElement;
 for(const [k,v] of Object.entries({'--reading-size':settings.size+'px','--reading-line':settings.line,'--reading-margin':settings.margin+'px','--reading-paragraph':settings.paragraph+'em','--reading-family':families[settings.family],'--reading-align':settings.alignment,'--reading-width':settings.width+'px','--reading-weight':settings.weight,'--reading-brightness':settings.brightness/100}))root.style.setProperty(k,v);
 root.dataset.theme=settings.theme;
 const themeMeta=document.querySelector('meta[name="theme-color"]');
 if(themeMeta)themeMeta.setAttribute('content',getComputedStyle(root).getPropertyValue('--bg').trim()||'#f4ead5');
 for(const k of ['line','margin','paragraph','family','alignment','theme','width','mode','weight','brightness'])$(k).value=String(settings[k]);
 $('brightness-label').textContent=settings.brightness+'%';$('weight-label').textContent=String(settings.weight);$('size-label').textContent=settings.size+' px';$('line-label').textContent=String(settings.line);$('margin-label').textContent=settings.margin+' px';$('paragraph-label').textContent=settings.paragraph+' em';
 setPref('offline-reader-settings-v3',JSON.stringify(settings));
 if(anchor!==null){setReadingMode(settings.mode==='horizontal',anchor);restoreAnchor(anchor.para,anchor.fraction,0);updateProgress();saveCurrent();}
}
$('small').onclick=()=>{settings.size--;applySettings(true);};$('large').onclick=()=>{settings.size++;applySettings(true);};
for(const k of ['line','margin','paragraph','family','alignment','theme','width','mode','weight','brightness'])$(k).addEventListener('change',()=>{settings[k]=['line','margin','paragraph','weight','brightness'].includes(k)?Number($(k).value):$(k).value;applySettings(true);});
$('reset-settings').onclick=()=>{settings={...defaults};applySettings(true);};
$('settings-toggle').onclick=()=>toggleDrawer('settings','settings-toggle');$('settings-close').onclick=()=>closeDrawers();$('nav-toggle').onclick=()=>toggleDrawer('nav-panel','nav-toggle');$('nav-close').onclick=()=>closeDrawers();
$('focus').onclick=()=>{const a=active?readAnchor():null;closeDrawers();const on=root.classList.toggle('focus-reading');$('focus').setAttribute('aria-pressed',String(on));$('focus').setAttribute('aria-label',on?'Вернуть меню':'На весь экран');$('focus').title=on?'Вернуть меню':'На весь экран';if(a){setReadingMode(settings.mode==='horizontal',a);restoreAnchor(a.para,a.fraction,0);updateProgress();saveCurrent();}};
function updateProgress(){if(!active)return;let v;if(pager.isEnabled()){v=pager.progress();$('progress-label').textContent=pager.current()+' / '+pager.total()+' стр.';}else{const w=viewport(),h=Math.max(1,w.scrollHeight-w.clientHeight);v=w.scrollHeight<=w.clientHeight?100:Math.max(0,Math.min(100,Math.round(w.scrollTop/h*100)));$('progress-label').textContent=v+'%';}$('progress').value=v;updateBookProgress(v);}
viewport().addEventListener('scroll',()=>{if(!pager.isEnabled())updateProgress();},{passive:true});
function readAnchor(){if(pager.isEnabled())return pager.anchor();let i=0;const w=viewport(),ps=$('text').querySelectorAll('p'),line=w.getBoundingClientRect().top+w.clientHeight*.25;for(let j=0;j<ps.length;j++){if(ps[j].getBoundingClientRect().top<=line)i=j;else break;}const r=ps[i]?.getBoundingClientRect();return {para:i,fraction:r&&r.height>0?Math.max(0,Math.min(.99,(line-r.top)/r.height)):0};}
function restoreAnchor(para,fraction,scroll){if(pager.isEnabled()){pager.restore(para,fraction);return;}const w=viewport(),p=$('text').querySelectorAll('p')[para];if(p&&(para>0||Number(fraction)>0)){const r=p.getBoundingClientRect();w.scrollTop=Math.max(0,r.top-w.getBoundingClientRect().top+w.scrollTop+r.height*Math.max(0,Math.min(.99,Number(fraction)||0))-w.clientHeight*.25);}else w.scrollTop=Math.max(0,Number(scroll)||0);}
function saveCurrent(){if(!active||opening||!items[idx]||L.sessionUid()!==activeUid)return;clearTimeout(saveTimer);const a=readAnchor();return L.setPosition(active.owner,active.id,items[idx].id,viewport().scrollTop,a.para,a.fraction).catch(()=>{});}
viewport().addEventListener('scroll',()=>{if(!active||opening||!items[idx]||pager.isEnabled())return;clearTimeout(saveTimer);saveTimer=setTimeout(saveCurrent,120);},{passive:true});
window.addEventListener('pagehide',saveCurrent);
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveCurrent();});
let verifyingAccess=false;
async function verifyIdentity(){
 const b=active,uid=activeUid,id=items[idx]?.id;if(!b)return;
 const close=()=>{if(active!==b)return;reset();status('Копия закрыта. Проверьте аккаунт, сохранённые главы и срок доступа.');refresh();};
 if(L.sessionUid()!==uid||(b.owner!==L.PUBLIC&&L.identity()?.scope!==b.owner)){close();return;}
 if(verifyingAccess)return;verifyingAccess=true;
 try{const latest=await L.accessState(b.owner,b.id,id);if(active===b&&L.sessionUid()===uid)b.expires=latest.expires;}
 catch(_){if(active===b&&items[idx]?.id===id)close();}
 finally{verifyingAccess=false;}
}
window.addEventListener('storage',e=>{if(e.key===null||e.key===L.MARK||e.key===L.AUTH){verifyIdentity();if(!active)refresh();}});
document.addEventListener('visibilitychange',verifyIdentity);
window.addEventListener('pageshow',verifyIdentity);
setInterval(verifyIdentity,30000);
['copy','cut','dragstart'].forEach(ev=>document.addEventListener(ev,e=>{const protectedText=active&&$('text').classList.contains('protected')&&$('text');const sel=window.getSelection();if(protectedText&&(e.target.closest?.('#text.protected, #search-results, .annotation-excerpt')||(sel?.anchorNode&&(protectedText.contains(sel.anchorNode)||$('search-results').contains(sel.anchorNode)||sel.anchorNode.parentElement?.closest?.('.annotation-excerpt')))))e.preventDefault();},true));
// Local book search. Decrypt only saved chapters, do not persist query or snippets.
function closeSearch(){++searchJob;$('search-panel').hidden=true;$('search-toggle').setAttribute('aria-expanded','false');$('search-results').replaceChildren();$('search-query').value='';$('search-status').textContent='';$('search-run').disabled=false;}
$('search-toggle').onclick=()=>{if(toggleDrawer('search-panel','search-toggle'))$('search-query').focus();};
$('search-close').onclick=closeSearch;
$('search-query').onkeydown=e=>{if(e.key==='Enter')runSearch();};
$('search-run').onclick=runSearch;
async function runSearch(){
 if(!active||opening||changing)return;const q=$('search-query').value.trim().toLocaleLowerCase('ru');if(q.length<2){$('search-status').textContent='Введите не менее двух символов.';return;}
 const job=++searchJob,b=active,uid=activeUid,cs=items.slice(),out=$('search-results');out.replaceChildren();let matches=0;
 const valid=()=>job===searchJob&&active===b&&L.sessionUid()===uid&&(b.owner===L.PUBLIC||(L.identity()?.scope===b.owner&&b.expires>Date.now()));
 $('search-run').disabled=true;
 try{
 for(let i=0;i<cs.length&&matches<100;i++){
  if(!valid())return;$('search-status').textContent='Поиск: '+(i+1)+' из '+cs.length+' глав…';
  const ch=await L.read(b.owner,b.id,cs[i].id);if(!valid())return;
  const ps=ch.text.split('\n\n').map(t=>t.trim()).filter(Boolean);
  for(let p=0;p<ps.length&&matches<100;p++){const t=ps[p],at=t.toLocaleLowerCase('ru').indexOf(q);if(at<0)continue;
   const hit=button('',async()=>{if(!valid()||opening||changing)return;closeSearch();if(i!==idx)await go(i);if(active!==b||L.sessionUid()!==uid||idx!==i)return;const para=$('text').querySelectorAll('p')[p];if(para){restoreAnchor(p,Math.min(.99,at/Math.max(1,para.textContent.length)),0);saveCurrent();}});hit.className='search-result';hit.append(node('strong',ch.title),node('span',(at>45?'…':'')+t.slice(Math.max(0,at-45),at+q.length+85)+(at+q.length+85<t.length?'…':'')));out.append(hit);matches++;
  }
  await new Promise(r=>setTimeout(r,0));
 }
 if(valid())$('search-status').textContent=matches===0?'В сохранённых главах ничего не найдено.':matches===100?'Показаны первые 100 совпадений. Уточните запрос.':'Найдено фрагментов: '+matches;
 }catch(e){if(valid())$('search-status').textContent='Не удалось завершить поиск: '+e.message;}finally{if(job===searchJob)$('search-run').disabled=false;}
}
// Reader tools, deliberately local: no network requests for annotations or page counts.
function fillChapter(el,chapter){const frag=document.createDocumentFragment();if(chapter.image){const img=node('img');img.alt='Иллюстрация к главе';img.className='chapter-image';img.src=chapter.image;frag.append(img);}for(const t of chapter.text.split('\n\n').map(t=>t.trim()).filter(Boolean))frag.append(node('p',t));el.replaceChildren(frag);}
function fingerprint(t){let h=2166136261;for(let i=0;i<t.length;i++){h^=t.charCodeAt(i);h=Math.imul(h,16777619);}return (h>>>0).toString(16);}
function currentMarks(){return marks.filter(a=>a.chapter===items[idx]?.id);}
function paintMarks(){
 const ps=$('text').querySelectorAll('p'),by=new Map();
 for(const a of currentMarks())for(const r of a.ranges){if(!by.has(r.p))by.set(r.p,[]);by.get(r.p).push({...r,color:a.color,id:a.id});}
 for(let i=0;i<ps.length;i++){const p=ps[i],t=p.textContent,rs=(by.get(i)||[]).filter(r=>r.hash===fingerprint(t)&&r.end<=t.length);
  if(!rs.length){if(p.querySelector('mark[data-annotation-color]'))p.textContent=t;continue;}
  const points=[...new Set([0,t.length,...rs.flatMap(r=>[r.start,r.end])])].sort((a,b)=>a-b),frag=document.createDocumentFragment();
  for(let j=1;j<points.length;j++){const a=points[j-1],b=points[j],match=rs.filter(r=>r.start<=a&&r.end>=b).at(-1);if(match){const m=node('mark',t.slice(a,b));m.dataset.annotationColor=match.color;m.dataset.annotationId=match.id;frag.append(m);}else frag.append(document.createTextNode(t.slice(a,b)));}
  p.replaceChildren(frag);
 }
}
function clearSelection(){selectionRanges=null;const panel=$('selection-tools');if(panel)panel.hidden=true;const note=$('selection-note');if(note)note.value='';try{const sel=window.getSelection();if(sel?.anchorNode&&$('text').contains(sel.anchorNode))sel.removeAllRanges();}catch(_){}}
function captureSelection(){
 if(!active||opening||noteBusy||L.sessionUid()!==activeUid)return;const sel=window.getSelection(),text=$('text');
 if(!sel||sel.isCollapsed||!sel.rangeCount||!text.contains(sel.anchorNode)||!text.contains(sel.focusNode))return;
 const range=sel.getRangeAt(0),ps=text.querySelectorAll('p'),out=[];let total=0;
 for(let i=0;i<ps.length;i++){const p=ps[i];if(!range.intersectsNode(p))continue;const t=p.textContent;let start=0,end=t.length;
  try{const pre=document.createRange();pre.selectNodeContents(p);if(p.contains(range.startContainer)){pre.setEnd(range.startContainer,range.startOffset);start=pre.toString().length;}if(p.contains(range.endContainer)){pre.selectNodeContents(p);pre.setEnd(range.endContainer,range.endOffset);end=pre.toString().length;}}catch(_){return;}
  if(end>start){total+=end-start;out.push({p:i,start,end,hash:fingerprint(t)});}
 }
 if(!out.length)return;
 if(out.length>30||total>3000){status('Для одной заметки выделите не более 3000 символов.');clearSelection();return;}
 selectionRanges=out;$('selection-length').textContent='Выделено '+total+' симв.';$('selection-tools').hidden=false;
}
document.addEventListener('selectionchange',captureSelection);
$('selection-cancel').onclick=clearSelection;
for(const b of document.querySelectorAll('.color-picks button'))b.onclick=()=>{selectionColor=b.dataset.color;for(const x of document.querySelectorAll('.color-picks button'))x.setAttribute('aria-pressed',String(x===b));};
$('selection-save').onclick=async()=>{
 if(!active||opening||noteBusy||!selectionRanges||L.sessionUid()!==activeUid)return;
 const b=active,uid=activeUid,ch=items[idx]?.id,anchor=readAnchor(),a={id:crypto.randomUUID(),chapter:ch,ranges:selectionRanges.map(r=>({...r})),color:selectionColor,note:$('selection-note').value.slice(0,1000),at:Date.now()};
 noteBusy=true;$('selection-save').disabled=true;
 try{await L.saveAnnotation(b.owner,b.id,a);if(active!==b||L.sessionUid()!==uid||items[idx]?.id!==ch)return;marks=await L.annotations(b.owner,b.id);if(active!==b||L.sessionUid()!==uid||items[idx]?.id!==ch)return;clearSelection();paintMarks();restoreAnchor(anchor.para,anchor.fraction,0);showNotes();status('Выделение сохранено на устройстве.');}
 catch(e){status(e.message);}finally{noteBusy=false;$('selection-save').disabled=false;}
};
function showNotes(){
 const list=$('notes-list');list.replaceChildren();if(!active)return;
 if(!marks.length){list.append(node('p','Пока нет выделений.'));return;}
 for(const a of marks){const row=node('div',null,'annotation-item'),ch=items.find(c=>c.id===a.chapter);const label=node('strong',ch?.title||'Глава недоступна');label.dataset.color=a.color;row.append(label,node('p',a.note||'Выделенный фрагмент'));
 const jump=button('Перейти',async()=>{const b=active,i=items.findIndex(c=>c.id===a.chapter);if(i<0||!b)return;const r=a.ranges[0];$('notes-panel').hidden=true;$('notes-toggle').setAttribute('aria-expanded','false');if(i!==idx)await go(i);if(active!==b||items[idx]?.id!==a.chapter)return;const p=$('text').querySelectorAll('p')[r.p];if(!p||fingerprint(p.textContent)!==r.hash){status('Текст главы изменился. Выделение не перенесено автоматически.');return;}restoreAnchor(r.p,r.start/Math.max(1,p.textContent.length),0);saveCurrent();});jump.disabled=!ch;
 const edit=button('Изменить заметку',()=>{const field=node('textarea');field.maxLength=1000;field.value=a.note;row.replaceChildren(label,field,button('Сохранить',async()=>{const b=active,uid=activeUid;try{await L.saveAnnotation(b.owner,b.id,{...a,note:field.value.slice(0,1000)});if(active!==b||L.sessionUid()!==uid)return;marks=await L.annotations(b.owner,b.id);if(active===b&&L.sessionUid()===uid)showNotes();}catch(e){status(e.message);}}),button('Отмена',showNotes));});
 const del=button('Удалить',async()=>{if(!confirm('Удалить выделение?'))return;const b=active,uid=activeUid,anchor=readAnchor();try{await L.deleteAnnotation(b.owner,b.id,a.id);if(active!==b||L.sessionUid()!==uid)return;marks=await L.annotations(b.owner,b.id);if(active!==b||L.sessionUid()!==uid)return;paintMarks();restoreAnchor(anchor.para,anchor.fraction,0);showNotes();}catch(e){status(e.message);}});
 const excerpt=button('Показать фрагмент',async()=>{if(!active||L.sessionUid()!==activeUid)return;const b=active,uid=activeUid,mark=a;try{const data=await L.read(b.owner,b.id,mark.chapter);if(active!==b||L.sessionUid()!==uid||!row.isConnected)return;const ps=data.text.split('\n\n').map(t=>t.trim()).filter(Boolean),parts=[];for(const r of mark.ranges){const t=ps[r.p];if(t&&fingerprint(t)===r.hash&&r.end<=t.length)parts.push(t.slice(r.start,r.end));}const value=parts.join(' … ');const old=row.querySelector('.annotation-excerpt');if(old)old.remove();const p=node('p',value?value.slice(0,300)+(value.length>300?'…':''):'Текст главы изменился.','annotation-excerpt');row.insertBefore(p,jump);}catch(e){if(active===b&&L.sessionUid()===uid)status(e.message);}});excerpt.disabled=!ch;row.append(jump,excerpt,edit,del);list.append(row);
 }
}
$('notes-toggle').onclick=()=>{if(toggleDrawer('notes-panel','notes-toggle'))showNotes();};
$('notes-close').onclick=()=>{$('notes-panel').hidden=true;$('notes-toggle').setAttribute('aria-expanded','false');};

const FONT_CATALOG=[{id:'font-lora',label:'Lora',path:'/fonts/Lora.ttf',weight:'400 700'},{id:'font-roboto',label:'Roboto',path:'/fonts/Roboto.ttf',weight:'100 900'},{id:'font-pt-serif',label:'PT Serif',path:'/fonts/PT-Serif.ttf',weight:'400'}];
function fontMessage(t){$('font-status').textContent=t;}
function fontMagic(bytes){if(!(bytes instanceof ArrayBuffer)||bytes.byteLength<12||bytes.byteLength>5000000)return false;const v=new DataView(bytes);return [0x00010000,0x4f54544f,0x774f4646,0x774f4632].includes(v.getUint32(0));}
async function addFont(record,persist=true){
 if(!fontMagic(record.bytes)||!/^font-[a-zA-Z0-9-]{1,80}$/.test(record.id)||typeof record.label!=='string')throw new Error('Файл шрифта не поддерживается.');
 const family='ReaderLocal_'+record.id.replace(/-/g,'_'),known=FONT_CATALOG.find(x=>x.id===record.id),face=new FontFace(family,record.bytes,{weight:known?.weight||'400'});
 await face.load();if(persist){const all=await L.storedFonts();if(!all.some(x=>x.id===record.id)&&(all.length>=12||all.reduce((n,x)=>n+(x.bytes?.byteLength||0),0)+record.bytes.byteLength>30000000))throw new Error('Лимит: 12 шрифтов и 30 МБ на устройство.');await L.saveFont(record);}
 if(loadedFonts.has(record.id))document.fonts.delete(loadedFonts.get(record.id).face);
 document.fonts.add(face);loadedFonts.set(record.id,{face,label:record.label,bytes:record.bytes.byteLength});families[record.id]=family+',Georgia,serif';
}
function renderFonts(){
 const select=$('family'),catalog=$('font-catalog'),installed=$('font-installed');for(const opt of Array.from(select.options))if(opt.value.startsWith('font-'))opt.remove();catalog.replaceChildren();installed.replaceChildren();
 for(const f of FONT_CATALOG){const row=node('div',null,'font-item');row.append(node('strong',f.label),button(loadedFonts.has(f.id)?'Выбрать':'Скачать для офлайн',async()=>{if(loadedFonts.has(f.id)){settings.family=f.id;applySettings(true);return;}if(!navigator.onLine){fontMessage('Подключитесь к интернету для загрузки шрифта.');return;}try{fontMessage('Загрузка '+f.label+'…');const res=await fetch(f.path,{credentials:'omit',cache:'no-store',redirect:'error'});if(!res.ok)throw Error('Не удалось загрузить шрифт');await addFont({id:f.id,label:f.label,bytes:await res.arrayBuffer()});renderFonts();settings.family=f.id;applySettings(true);fontMessage('Шрифт сохранён. Интернет больше не нужен.');}catch(e){fontMessage(e.message);}}));catalog.append(row);}
 for(const [id,f] of loadedFonts){const opt=node('option',f.label);opt.value=id;select.append(opt);const row=node('div',null,'font-item');row.append(node('span',f.label+' · '+Math.ceil(f.bytes/1024)+' КБ'),button('Удалить',async()=>{try{await L.deleteFont(id);document.fonts.delete(f.face);loadedFonts.delete(id);delete families[id];if(settings.family===id)settings.family='serif';renderFonts();applySettings(true);}catch(e){fontMessage(e.message);}}));installed.append(row);}
 select.value=settings.family;
}
async function loadFonts(){try{for(const r of await L.storedFonts()){try{await addFont(r,false);}catch(_){}}}catch(e){fontMessage('Не удалось открыть сохранённые шрифты.');}renderFonts();}
$('font-file').onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{if(file.size>5000000)throw Error('Шрифт должен быть не больше 5 МБ.');const id='font-'+crypto.randomUUID(),label=file.name.replace(/\.[^.]+$/,'').slice(0,90)||'Мой шрифт';await addFont({id,label,bytes:await file.arrayBuffer()});renderFonts();settings.family=id;applySettings(true);fontMessage('Шрифт добавлен.');}catch(err){fontMessage(err.message);}finally{e.target.value='';}};

function updateBookProgress(chapterPct){
 if(!active)return;const total=items.length,partial=total<active.total||active.preview;
 let percent=total?Math.round((idx+chapterPct/100)/total*100):0;
 if(pageCounts&&pageCounts.length===total){
  const before=pageCounts.slice(0,idx).reduce((a,b)=>a+b,0),all=pageCounts.reduce((a,b)=>a+b,0),cur=pager.isEnabled()?Math.min(pageCounts[idx],pager.current()):Math.max(1,Math.ceil(pageCounts[idx]*chapterPct/100));
  percent=all?Math.round((before+cur)/all*100):0;const nav=$('book-page-nav');nav.hidden=!pager.isEnabled();if(!nav.hidden){const range=$('book-page-range'),input=$('book-page-input');range.max=input.max=String(all);if(document.activeElement!==range)range.value=String(before+cur);if(document.activeElement!==input)input.value=String(before+cur);}$('book-page-label').textContent=(pager.isEnabled()?'':'≈ ')+(before+cur)+' из '+all+' стр. '+(partial?'сохранённой части':'книги');
 }
 $('book-progress-bar').value=Math.min(100,percent);$('book-progress-label').textContent='Глава '+(idx+1)+' из '+total+' · '+percent+'% '+(partial?'сохранённой части':'книги');
}
async function jumpBookPage(value){if(pageJumping||opening||changing||!active||!pager.isEnabled()||!pageCounts)return;const b=active,counts=pageCounts,all=counts.reduce((a,b)=>a+b,0);let n=Math.max(1,Math.min(all,Math.floor(Number(value)||1))),i=0;while(i<counts.length-1&&n>counts[i]){n-=counts[i];i++;}pageJumping=true;for(const id of ['book-page-range','book-page-input','book-page-go'])$(id).disabled=true;try{if(i!==idx)await go(i);if(active!==b||pageCounts!==counts||idx!==i||!pager.isEnabled())return;pager.show(n-1);await saveCurrent();$('book-page-range').value=String(counts.slice(0,i).reduce((a,b)=>a+b,0)+pager.current());$('book-page-input').value=$('book-page-range').value;closeDrawers();}finally{pageJumping=false;for(const id of ['book-page-range','book-page-input','book-page-go'])$(id).disabled=false;}}
$('book-page-range').oninput=()=>{$('book-page-input').value=$('book-page-range').value;};$('book-page-range').onchange=()=>jumpBookPage($('book-page-range').value);$('book-page-go').onclick=()=>jumpBookPage($('book-page-input').value);$('book-page-input').onkeydown=e=>{if(e.key==='Enter')jumpBookPage(e.target.value);};
$('calculate-pages').onclick=async()=>{
 if(!active||measuring)return;const b=active,uid=activeUid,job=++pageJob,cs=items.slice();measuring=true;$('calculate-pages').disabled=true;
 const measure=node('div',null,'page-viewport is-paged page-measure'),article=node('article');measure.style.width=viewport().clientWidth+'px';measure.style.height=viewport().clientHeight+'px';measure.style.setProperty('--reader-column-width',viewport().clientWidth+'px');measure.style.setProperty('--reader-column-height',viewport().clientHeight+'px');measure.append(article);document.querySelector('main').append(measure);
 const counts=[];try{for(let i=0;i<cs.length;i++){
  if(job!==pageJob||active!==b||L.sessionUid()!==uid)return;
  $('book-page-label').textContent='Расчёт '+(i+1)+' из '+cs.length+' глав…';
  const ch=await L.read(b.owner,b.id,cs[i].id);if(job!==pageJob||active!==b||L.sessionUid()!==uid)return;fillChapter(article,ch);
  const img=article.querySelector('img');if(img&&!img.complete)await Promise.race([img.decode().catch(()=>{}),new Promise(r=>setTimeout(r,200))]);
  if(job!==pageJob||active!==b||L.sessionUid()!==uid)return;
  counts.push(Math.max(1,Math.ceil((measure.scrollWidth-2)/Math.max(1,measure.clientWidth))));
  await new Promise(r=>setTimeout(r,0));
 }if(job===pageJob){pageCounts=counts;updateProgress();}}
 catch(e){if(job===pageJob)$('book-page-label').textContent='Не удалось рассчитать: '+e.message;}
 finally{article.replaceChildren();measure.remove();if(job===pageJob){measuring=false;$('calculate-pages').disabled=false;}}
};
window.addEventListener('resize',()=>{$('book-page-nav').hidden=true;++pageJob;measuring=false;pageCounts=null;$('calculate-pages').disabled=false;$('book-page-label').textContent='';updateProgress();});

window.addEventListener('online',()=>{$('connection').textContent='Интернет доступен · откройте сайт для синхронизации';});
window.addEventListener('offline',()=>{$('connection').textContent='Без интернета';});
$('connection').textContent=navigator.onLine?'Локальная библиотека':'Без интернета';
(async()=>{await loadFonts();applySettings();await refresh();try{const raw=sessionStorage.getItem('offline-handoff-v3');sessionStorage.removeItem('offline-handoff-v3');const h=raw?JSON.parse(raw):null;if(h&&h.uid!==L.sessionUid())return;const book=h?.book||new URLSearchParams(location.hash.slice(1)).get('read');if(!book)return;const books=(await L.list()).filter(b=>b.id===book&&(!h||b.owner===h.owner)&&(!b.expires||b.expires>Date.now())).sort((a,b)=>Number(b.owner!==L.PUBLIC)-Number(a.owner!==L.PUBLIC));if(books[0])await openBook(books[0]);}catch(_){} })();
})();