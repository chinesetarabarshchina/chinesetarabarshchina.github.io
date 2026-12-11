/* Offline library: no API responses in CacheStorage. Public previews and private copies have separate scopes. */
(function(){
'use strict';
const DB='tarabar-offline-v1',MARK='tarabar-offline-owner-v1',AUTH='sb-dytcthyberbwhnyyiadg-auth-token',PUBLIC='public',LEASE=30*86400000;
let dbPromise;
const enc=new TextEncoder(),dec=new TextDecoder();
function req(r){return new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);});}
function done(t){return new Promise((ok,fail)=>{t.oncomplete=ok;t.onabort=t.onerror=()=>fail(t.error||new Error('Хранилище недоступно'));});}
function db(){if(!dbPromise)dbPromise=new Promise((ok,fail)=>{
 const r=indexedDB.open(DB,1);
 r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('books',{keyPath:['owner','id']});const c=d.createObjectStore('chapters',{keyPath:['owner','book','id']});c.createIndex('book',['owner','book']);d.createObjectStore('keys');d.createObjectStore('positions',{keyPath:['owner','book']});};
 r.onsuccess=()=>{const d=r.result;d.onversionchange=()=>{d.close();dbPromise=null;};ok(d);};r.onerror=()=>{dbPromise=null;fail(r.error);};r.onblocked=()=>{dbPromise=null;fail(new Error('Закройте другие вкладки сайта'));};
});return dbPromise;}
function readMark(){try{const m=JSON.parse(localStorage.getItem(MARK)||'null');return m&&typeof m.uid==='string'&&typeof m.scope==='string'&&m.scope.startsWith('private:')?m:null;}catch(_){return null;}}
function sessionUid(){for(const name of ['localStorage','sessionStorage'])try{const a=JSON.parse(window[name].getItem(AUTH)||'null');const u=a?.user||a?.session?.user;if(typeof u?.id==='string')return u.id;}catch(_){}return null;}
function identity(){const m=readMark();return m&&sessionUid()===m.uid?m:null;}
function allowed(owner){return owner===PUBLIC||identity()?.scope===owner;}
function requireOwner(owner){if(!allowed(owner))throw new Error('Аккаунт изменился. Войдите снова.');}
async function get(store,key){const d=await db();return req(d.transaction(store).objectStore(store).get(key));}
async function all(store){const d=await db();return req(d.transaction(store).objectStore(store).getAll());}
async function write(store,value,key){const d=await db();if(value?.owner){if(store==='positions'){if(!positionAllowed(value.owner))throw new Error('Аккаунт изменился');}else requireOwner(value.owner);}const t=d.transaction(store,'readwrite'),p=done(t);if(key===undefined)t.objectStore(store).put(value);else t.objectStore(store).put(value,key);await p;}
async function purgeScope(scope){if(!scope||scope===PUBLIC)return;const d=await db(),t=d.transaction(['books','chapters','positions','keys'],'readwrite'),p=done(t);for(const n of ['books','chapters','positions']){const r=t.objectStore(n).openCursor();r.onsuccess=()=>{const c=r.result;if(c){if(c.value.owner===scope)c.delete();c.continue();}};}const ks=t.objectStore('keys');ks.delete(scope);const ar=ks.openCursor(IDBKeyRange.bound(['annotation',scope],['annotation',scope,[]]));ar.onsuccess=()=>{const c=ar.result;if(c){c.delete();c.continue();}};await p;}
function invalidate(uid){const m=readMark();if(!m||m.uid===uid)return;try{localStorage.removeItem(MARK);const prefix='offline-pos-v4:'+encodeURIComponent(m.scope)+':';for(let i=localStorage.length-1;i>=0;i--){const k=localStorage.key(i);if(k?.startsWith(prefix))localStorage.removeItem(k);}}catch(_){}purgeScope(m.scope).catch(console.warn);}
function beginPrivate(uid){if(!uid||sessionUid()!==uid)throw new Error('Войдите в аккаунт в обычном браузере.');invalidate(uid);let m=identity();if(!m){m={uid,scope:'private:'+crypto.randomUUID()};localStorage.setItem(MARK,JSON.stringify(m));if(identity()?.scope!==m.scope)throw new Error('Браузер не сохраняет сеанс.');}return m.scope;}
async function keyFor(owner,create){requireOwner(owner);let k=await get('keys',owner);if(k||!create)return k;const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);const d=await db();requireOwner(owner);const t=d.transaction('keys','readwrite'),p=done(t),s=t.objectStore('keys');const r=s.get(owner);r.onsuccess=()=>{if(!r.result)s.add(candidate,owner);};await p;requireOwner(owner);return get('keys',owner);}
function aad(owner,book,id){return enc.encode(JSON.stringify([owner,book,id]));}
function safeImage(v){return typeof v==='string'&&v.length<=12000000&&/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(v)?v:'';}
async function save(owner,meta,chapter,plain,image=''){
 requireOwner(owner);const book=String(meta.id),id=String(chapter.id);const r={owner,book,id,title:String(chapter.title||'Глава'),rank:chapter.rank};
 if(typeof plain!=='string'||!plain.trim()||plain==='__NO_ACCESS__')throw new Error('Текст главы недоступен');
 image=safeImage(image);if(owner===PUBLIC){r.text=plain;r.image=image;}else{const k=await keyFor(owner,true);if(!k)throw new Error('Ключ недоступен');const iv=crypto.getRandomValues(new Uint8Array(12));r.iv=iv;r.cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(owner,book,id)},k,enc.encode(JSON.stringify({text:plain,image})));r.format=2;}
 const d=await db();requireOwner(owner);const t=d.transaction(['books','chapters'],'readwrite'),p=done(t);const b={owner,id:book,title:String(meta.title),author:String(meta.author||''),total:Number(meta.total)||0,updated:Date.now(),expires:owner===PUBLIC?0:Date.now()+LEASE,preview:!!meta.preview};t.objectStore('books').put(b);t.objectStore('chapters').put(r);await p;
}
async function list(){const rows=await all('books');const m=identity();return rows.filter(b=>b.owner===PUBLIC||b.owner===m?.scope).sort((a,b)=>b.updated-a.updated);}
async function chapters(owner,book){requireOwner(owner);const d=await db(),r=await new Promise((ok,fail)=>{const a=[],cursor=d.transaction('chapters').objectStore('chapters').index('book').openCursor(IDBKeyRange.only([owner,String(book)]));cursor.onerror=()=>fail(cursor.error);cursor.onsuccess=()=>{const c=cursor.result;if(!c){ok(a);return;}const {id,title,rank}=c.value;a.push({id,title,rank});c.continue();};});requireOwner(owner);return r.sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id));}
// Recheck actual IndexedDB access, including revocation/deletion by another tab.
async function accessState(owner,book,id){
 requireOwner(owner);book=String(book);const d=await db();requireOwner(owner);
 const t=d.transaction(['books','chapters']),b=await req(t.objectStore('books').get([owner,book]));
 if(!b||(owner!==PUBLIC&&!(b.expires>Date.now())))throw new Error('Срок доступа истёк или сохранённая копия удалена.');
 if(id!=null&&!(await req(t.objectStore('chapters').getKey([owner,book,String(id)]))))throw new Error('Глава больше не сохранена.');
 requireOwner(owner);return b;
}
// Refresh metadata and remove chapters no longer available on an explicit online download.
async function reconcileBook(owner,meta,target){
 requireOwner(owner);const book=String(meta.id),wanted=new Map(target.map(c=>[String(c.id),c]));const d=await db();requireOwner(owner);
 const t=d.transaction(['books','chapters'],'readwrite'),finished=done(t),bs=t.objectStore('books'),cs=t.objectStore('chapters');
 const r=bs.get([owner,book]);r.onsuccess=()=>{if(!allowed(owner)){t.abort();return;}const b=r.result;if(!b)return;
  const cur=cs.index('book').openCursor(IDBKeyRange.only([owner,book]));let kept=0;
  cur.onsuccess=()=>{if(!allowed(owner)){t.abort();return;}const c=cur.result;if(c){const ch=wanted.get(c.value.id);if(!ch)c.delete();else{kept++;if(c.value.rank!==ch.rank||c.value.title!==String(ch.title||'Глава'))c.update({...c.value,rank:ch.rank,title:String(ch.title||'Глава')});}c.continue();}
   else if(!kept)bs.delete([owner,book]);else bs.put({...b,title:String(meta.title),author:String(meta.author||''),total:target.length,preview:!!meta.preview});
  };
 };await finished;requireOwner(owner);
}
async function read(owner,book,id){requireOwner(owner);book=String(book);id=String(id);const b=await get('books',[owner,book]);if(!b)throw new Error('Книга не сохранена');if(owner!==PUBLIC&&(!(b.expires>Date.now())))throw new Error('Срок офлайн-доступа истёк. Подключитесь к интернету и обновите доступ.');const r=await get('chapters',[owner,book,id]);if(!r)throw new Error('Глава не сохранена');let text,image='';if(owner===PUBLIC){text=r.text;image=safeImage(r.image);}else{const k=await keyFor(owner,false);if(!k)throw new Error('Ключ недоступен. Сохраните книгу заново.');const payload=dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:r.iv,additionalData:aad(owner,book,id)},k,r.cipher));if(r.format===2){const parsed=JSON.parse(payload);text=parsed.text;image=safeImage(parsed.image);}else text=payload;}await accessState(owner,book,id);if(typeof text!=='string')throw new Error('Повреждённая копия главы');return {text,image,title:r.title};}
async function remove(owner,book){requireOwner(owner);book=String(book);const d=await db();requireOwner(owner);const t=d.transaction(['books','chapters','positions'],'readwrite'),p=done(t);t.objectStore('books').delete([owner,book]);t.objectStore('positions').delete([positionOwner(owner),book]);try{localStorage.removeItem(journalKey(positionOwner(owner),book));}catch(_){}const r=t.objectStore('chapters').index('book').openCursor(IDBKeyRange.only([owner,book]));r.onsuccess=()=>{const c=r.result;if(c){c.delete();c.continue();}};await p;}
async function reconcile(uid,ids){const m=identity();if(!m||m.uid!==uid)return;const allow=new Set(ids.map(String));for(const b of await list()){if(b.owner!==m.scope||!allowed(m.scope))continue;if(!allow.has(b.id))await remove(b.owner,b.id);else await write('books',{...b,expires:Date.now()+LEASE});}}
function positionOwner(owner){return owner===PUBLIC?'public-position:'+(sessionUid()||'guest'):owner;}
function positionAllowed(owner){return owner.startsWith('public-position:')?owner===positionOwner(PUBLIC):allowed(owner);}
function journalKey(owner,book){return 'offline-pos-v4:'+encodeURIComponent(owner)+':'+encodeURIComponent(String(book));}
function journalRead(owner,book){try{if(!positionAllowed(owner))return null;const p=JSON.parse(localStorage.getItem(journalKey(owner,book))||'null');return p?.owner===owner&&p.book===String(book)&&Number.isFinite(p.at)?p:null;}catch(_){return null;}}
function journalWrite(p){try{if(positionAllowed(p.owner))localStorage.setItem(journalKey(p.owner,p.book),JSON.stringify(p));}catch(_){}}
async function position(owner,book){requireOwner(owner);const key=positionOwner(owner),r=await get('positions',[key,String(book)]);if(!positionAllowed(key))throw new Error('Аккаунт изменился');const j=journalRead(key,book);return j&&(!r||j.at>=r.at)?j:r;}
async function setPosition(owner,book,id,scroll,para=0,fraction=0){requireOwner(owner);const uid=sessionUid(),p={owner:positionOwner(owner),book:String(book),id:String(id),scroll:Math.max(0,Number(scroll)||0),para:Math.max(0,Math.floor(Number(para)||0)),fraction:Math.max(0,Math.min(.99,Number(fraction)||0)),at:Date.now(),uid:uid||null};journalWrite(p);await write('positions',p);}
async function pendingPositions(uid){if(!uid||sessionUid()!==uid)return [];const result=new Map((await all('positions')).filter(p=>p.uid===uid&&positionAllowed(p.owner)).map(p=>[journalKey(p.owner,p.book),p]));for(const b of await list()){const key=positionOwner(b.owner),p=journalRead(key,b.id);if(p?.uid===uid&&(!result.has(journalKey(key,b.id))||p.at>=result.get(journalKey(key,b.id)).at))result.set(journalKey(key,b.id),p);}return sessionUid()===uid?[...result.values()]:[];}
async function importPosition(owner,book,p){if(!p||!p.ch||!Number.isFinite(Number(p.t)))return;requireOwner(owner);const d=await db();requireOwner(owner);const key=positionOwner(owner),t=d.transaction('positions','readwrite'),finished=done(t),st=t.objectStore('positions'),r=st.get([key,String(book)]);r.onsuccess=()=>{const j=journalRead(key,book);if(positionAllowed(key)&&(!r.result||Number(r.result.at)<Number(p.t))&&(!j||j.at<Number(p.t))){const value={owner:key,book:String(book),id:String(p.ch),scroll:0,para:Math.max(0,Math.floor(Number(p.p)||0)),fraction:Math.max(0,Math.min(.99,Number(p.f)||0)),at:Number(p.t),uid:sessionUid()};st.put(value);journalWrite(value);}};await finished;}
// Annotations: separate entries, no copies of book text. Private notes are encrypted.
// Existing database schema stays unchanged; no Supabase storage or network calls.
function annotationOwner(owner){requireOwner(owner);return owner===PUBLIC?positionOwner(PUBLIC):owner;}
async function annotationScope(owner,book){
 const scope=annotationOwner(owner),b=await get('books',[owner,String(book)]);
 if(!b||(owner!==PUBLIC&&b.expires<=Date.now())||annotationOwner(owner)!==scope)throw new Error('Доступ к книге не подтверждён.');
 return scope;
}
async function keyEntries(prefix){const d=await db(),t=d.transaction('keys'),st=t.objectStore('keys'),range=IDBKeyRange.bound(prefix,[...prefix,[]]);return req(st.getAll(range));}
function validateAnnotation(a){
 if(!a||typeof a.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(a.id)||typeof a.chapter!=='string'||a.chapter.length>200||!Array.isArray(a.ranges)||!a.ranges.length||a.ranges.length>30||!['gold','rose','mint','blue'].includes(a.color)||typeof a.note!=='string'||a.note.length>1000)return false;
 return a.ranges.every(r=>Number.isSafeInteger(r.p)&&r.p>=0&&r.p<=1000000&&Number.isSafeInteger(r.start)&&Number.isSafeInteger(r.end)&&r.start>=0&&r.end>r.start&&r.end-r.start<=10000&&typeof r.hash==='string'&&/^[0-9a-f]{1,8}$/.test(r.hash));
}
async function annotations(owner,book){
 book=String(book);const scope=await annotationScope(owner,book);
 const rows=await keyEntries(['annotation',scope,book]),out=[];
 const key=owner===PUBLIC?null:await keyFor(owner,false);
 for(const r of rows){try{let a=r.data;if(owner!==PUBLIC){if(!key||!r.cipher)continue;const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:r.iv,additionalData:aad(scope,'annotation:'+book,r.id)},key,r.cipher);a=JSON.parse(dec.decode(raw));}if(validateAnnotation(a))out.push(a);}catch(_){}}
 if(await annotationScope(owner,book)!==scope)throw new Error('Аккаунт изменился');
 return out.sort((a,b)=>a.at-b.at);
}
async function saveAnnotation(owner,book,a){
 book=String(book);if(!validateAnnotation(a))throw new Error('Некорректное выделение');
 const scope=await annotationScope(owner,book),entry={id:a.id};
 const record={id:a.id,chapter:a.chapter,ranges:a.ranges.map(r=>({p:r.p,start:r.start,end:r.end,hash:r.hash})),color:a.color,note:a.note,at:Number(a.at)||Date.now()};
 if(owner===PUBLIC)entry.data=record;
 else{const k=await keyFor(owner,false);if(!k)throw new Error('Ключ недоступен');entry.iv=crypto.getRandomValues(new Uint8Array(12));entry.cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:entry.iv,additionalData:aad(scope,'annotation:'+book,a.id)},k,enc.encode(JSON.stringify(record)));}
 if(await annotationScope(owner,book)!==scope)throw new Error('Аккаунт изменился');
 const d=await db();if(annotationOwner(owner)!==scope)throw new Error('Аккаунт изменился');const t=d.transaction('keys','readwrite'),finished=done(t);t.objectStore('keys').put(entry,['annotation',scope,book,a.id]);await finished;
}
async function deleteAnnotation(owner,book,id){
 const scope=await annotationScope(owner,String(book)),d=await db();if(annotationOwner(owner)!==scope)throw new Error('Аккаунт изменился');const t=d.transaction('keys','readwrite'),finished=done(t);t.objectStore('keys').delete(['annotation',scope,String(book),String(id)]);await finished;
}
async function storedFonts(){return keyEntries(['reader-font']);}
async function saveFont(record){if(!record||!/^font-[a-zA-Z0-9-]{1,80}$/.test(record.id)||typeof record.label!=='string'||record.label.length>90||!(record.bytes instanceof ArrayBuffer)||record.bytes.byteLength>5000000)throw new Error('Некорректный файл шрифта');const d=await db(),t=d.transaction('keys','readwrite'),finished=done(t);t.objectStore('keys').put(record,['reader-font',record.id]);await finished;}
async function deleteFont(id){const d=await db(),t=d.transaction('keys','readwrite'),finished=done(t);t.objectStore('keys').delete(['reader-font',String(id)]);await finished;}

async function persist(){try{return await navigator.storage?.persist?.();}catch(_){return false;}}
window.OfflineLibrary=Object.freeze({PUBLIC,identity,sessionUid,invalidate,beginPrivate,save,list,chapters,read,accessState,reconcileBook,remove,reconcile,position,setPosition,pendingPositions,importPosition,safeImage,annotations,saveAnnotation,deleteAnnotation,storedFonts,saveFont,deleteFont,persist,MARK,AUTH});
})();