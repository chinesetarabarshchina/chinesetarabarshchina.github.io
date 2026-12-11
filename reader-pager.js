/* Shared horizontal reader. Only already-authorized DOM text is used. */
(function(){
'use strict';
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function attach(text,{onChange=()=>{},onEdge=()=>{}}={}){
 const wrap=document.createElement('div');wrap.className='page-viewport';
 text.before(wrap);wrap.append(text);
 const bar=document.createElement('div');bar.className='page-controls';bar.hidden=true;
 const make=(tag,label)=>{const e=document.createElement(tag);if(label)e.textContent=label;return e;};
 const prev=make('button','←'),next=make('button','→'),label=make('span'),range=make('input');
 prev.type=next.type='button';prev.setAttribute('aria-label','Предыдущая страница');next.setAttribute('aria-label','Следующая страница');
 range.type='range';range.min='1';range.step='1';range.setAttribute('aria-label','Страница главы');
 bar.append(prev,label,next,range);wrap.after(bar);
 let enabled=false,page=0,lastWidth=0,lastHeight=0,lastAnchor=null,resizeTimer,gesture=null,muted=false;
 const width=()=>Math.max(1,wrap.clientWidth);
 const count=()=>Math.max(1,Math.ceil((wrap.scrollWidth-2)/width()));
 function draw(){const n=count();label.textContent='Стр. '+(page+1)+' / '+n;range.max=String(n);range.value=String(page+1);range.disabled=n<=1;}
 function show(i,notify=true){if(!enabled)return;page=clamp(Math.round(i)||0,0,count()-1);wrap.scrollLeft=page*width();draw();lastAnchor=anchor();if(notify&&!muted)onChange();}
 function step(d){if(!enabled)return;const i=page+d;if(i<0||i>=count())onEdge(d);else show(i);}
 function rects(p){return Array.from(p.getClientRects()).filter(r=>r.height>0&&r.width>0);}
 function anchor(){
  const ps=text.querySelectorAll('p'),base=wrap.getBoundingClientRect().left,actual=wrap.scrollLeft;
  const left=base-actual+page*width(),right=left+width();
  let best={para:0,fraction:0};
  for(let i=0;i<ps.length;i++){
   const rs=rects(ps[i]);let passed=0,total=rs.reduce((n,r)=>n+r.height,0);
   for(const r of rs){if(r.right>left+1&&r.left<right-1)return {para:i,fraction:total?clamp(passed/total,0,.99):0};passed+=r.height;}
   if(rs.length&&rs[0].left<right)best={para:i,fraction:0};
  }
  return best;
 }
 function restore(para=0,fraction=0){
  if(!enabled)return;const ps=text.querySelectorAll('p'),p=ps[clamp(Number(para)||0,0,Math.max(0,ps.length-1))];
  if(!p||(!para&&!fraction)){show(0,false);return;}
  const rs=rects(p),total=rs.reduce((n,r)=>n+r.height,0);let target=total*clamp(Number(fraction)||0,0,.99),r=rs[0];for(const q of rs){r=q;if(target<q.height)break;target-=q.height;}
  if(r)show(Math.floor((r.left-wrap.getBoundingClientRect().left+wrap.scrollLeft+2)/width()),false);else show(0,false);
 }
 function layout(){wrap.style.setProperty('--reader-column-width',width()+'px');wrap.style.setProperty('--reader-column-height',Math.max(1,wrap.clientHeight)+'px');}
 function mode(on,a){muted=true;enabled=!!on;wrap.classList.toggle('is-paged',enabled);bar.hidden=!enabled;if(enabled){layout();lastWidth=width();lastHeight=wrap.clientHeight;restore(a?.para,a?.fraction);draw();}else{wrap.scrollLeft=0;page=0;wrap.style.removeProperty('--reader-column-width');wrap.style.removeProperty('--reader-column-height');}muted=false;return enabled;}
 function validLayout(){if(!enabled)return true;const bounds=wrap.getBoundingClientRect();const walk=document.createTreeWalker(text,NodeFilter.SHOW_TEXT),r=document.createRange();let n;while(n=walk.nextNode()){if(!n.textContent.trim())continue;r.selectNodeContents(n);if(Array.from(r.getClientRects()).some(x=>x.height>0&&x.width>0&&(x.bottom>bounds.bottom+3||x.top<bounds.top-3)))return false;}return true;}
 function reflow(a){if(!enabled)return;layout();lastWidth=width();lastHeight=wrap.clientHeight;restore(a?.para,a?.fraction);draw();}
 prev.onclick=()=>step(-1);next.onclick=()=>step(1);range.oninput=()=>show(Number(range.value)-1);
 wrap.addEventListener('touchstart',e=>{if(enabled&&e.touches.length===1){const t=e.touches[0];gesture={x:t.clientX,y:t.clientY,at:Date.now()};}else gesture=null;},{passive:true});
 wrap.addEventListener('touchend',e=>{if(!enabled||!gesture)return;const g=gesture;gesture=null;const t=e.changedTouches[0];if(!t)return;const sel=window.getSelection();if(sel&&!sel.isCollapsed&&sel.anchorNode&&text.contains(sel.anchorNode))return;const dx=t.clientX-g.x,dy=t.clientY-g.y;if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.25){step(dx<0?1:-1);return;}if(Date.now()-g.at<350&&Math.abs(dx)<12&&Math.abs(dy)<12){const r=wrap.getBoundingClientRect(),x=(t.clientX-r.left)/r.width;if(x<.23)step(-1);else if(x>.77)step(1);}},{passive:true});
 wrap.addEventListener('touchcancel',()=>{gesture=null;},{passive:true});
 wrap.addEventListener('pointerup',e=>{if(!enabled||e.pointerType!=='mouse'||e.button!==0||window.getSelection()?.toString())return;const r=wrap.getBoundingClientRect(),x=(e.clientX-r.left)/r.width;if(x<.23)step(-1);else if(x>.77)step(1);});
 wrap.addEventListener('keydown',e=>{if(!enabled||!['ArrowLeft','ArrowRight','PageUp','PageDown'].includes(e.key))return;e.preventDefault();step(['ArrowLeft','PageUp'].includes(e.key)?-1:1);});
 wrap.tabIndex=0;wrap.setAttribute('aria-label','Текст главы');
 function resize(){if(!enabled||(lastWidth===width()&&lastHeight===wrap.clientHeight))return;const a=lastAnchor||anchor();clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(enabled)reflow(a);},60);}window.addEventListener('resize',resize);if(window.ResizeObserver)new ResizeObserver(resize).observe(wrap);
 return {mode,restore,anchor,step,show,draw,reflow,validLayout,isEnabled:()=>enabled,progress:()=>count()<=1?100:Math.round((page+1)/count()*100),current:()=>page+1,total:count};
}
window.ReaderPager=Object.freeze({attach});
})();