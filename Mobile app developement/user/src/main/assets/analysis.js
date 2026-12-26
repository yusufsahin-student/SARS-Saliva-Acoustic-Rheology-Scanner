"use strict";
let spanIndex=1, anchor=new Date(), metric=0, selectedPoint=-1;
const dayStart=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate());
const shiftDays=(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n);
const dateLabel=(d,year=false)=>d.toLocaleDateString('tr-TR',{day:'numeric',month:'short',year:year?'numeric':undefined});
const average=a=>a.reduce((sum,x)=>sum+x,0)/a.length;
function bounds(d,span){
 const start=span===2?new Date(d.getFullYear(),d.getMonth(),1):
  shiftDays(d,span===1?-((d.getDay()+6)%7):0);
 const end=span===2?new Date(start.getFullYear(),start.getMonth()+1,1):shiftDays(start,span?7:1);
 return {start,end};
}
function showPeriod(span=spanIndex,step=0){
 const {start,end}=bounds(anchor,spanIndex);
 if(step)anchor=step<0?shiftDays(start,-1):end;
 if(step===2||anchor>Date.now())anchor=new Date();
 spanIndex=span;selectedPoint=-1;render();
}
function groupDays(records){
 const days=new Map();
 for(const r of records){
  const day=+dayStart(new Date(r.time));
  if(!days.has(day))days.set(day,[]);
  days.get(day).push(r);
 }
 return [...days].sort((a,b)=>a[0]-b[0]);
}
function reference(records,time){
 const days=groupDays(records.filter(r=>r.time<+dayStart(new Date(time))&&Number.isFinite(r.fr))).slice(0,3);
 return {count:days.length,value:days.length===3?average(days.map(([,items])=>average(items.map(r=>r.fr)))):null};
}
function baselineNote(records,time,fr){
 if(!active().compare)return '';
 const base=reference(records,time);
 if(!base.value)return `<p class="hint">Kişisel referans için ilk 3 ölçüm gününün tamamlanması gerekir. Önceki gün sayısı: ${base.count}/3.</p>`;
 const percent=Number(((fr-base.value)/base.value*100).toFixed(5));
 return `<section class="delta"><small>İlk 3 günün referansı · ${frequency(base.value)}</small>
 <div class="row">Frekans değişimi <strong>${percent>0?'+':percent<0?'−':''}%${fmt(Math.abs(percent),5)}</strong></div></section>`;
}
function pointsFor(records,start,end,span,m){
 const raw=records.filter(r=>r.time>=+start&&r.time<+end)
  .map(r=>({time:r.time,v:m?r.temperature?.[m-1]:r.fr})).filter(r=>Number.isFinite(r.v))
  .sort((a,b)=>a.time-b.time);
 if(!span)return raw.map(r=>({...r,n:1}));
 return groupDays(raw).map(([time,group])=>({time,v:average(group.map(r=>r.v)),n:group.length}));
}
function trendChart(points,start,end,index){
 const values=points.map(p=>metric?active().temp==='°F'?p.v*1.8+32:p.v:p.v-points[0].v);
 const low=Math.min(...values),high=Math.max(...values),pad=Math.max((high-low)*.12,metric ? .01 : .1);
 const min=low-pad,max=high+pad;
 const days=spanIndex===2?shiftDays(end,-1).getDate():7;
 const x=i=>60+242*i;
 const pos=points.map((p,i)=>{
  const d=new Date(p.time);
  const frac=!spanIndex?(p.time-start)/(end-start):spanIndex===1?((d.getDay()+6)%7)/6:(d.getDate()-1)/(days-1);
  return [x(frac),16+124*(max-values[i])/(max-min)];
 });
 const ticks=spanIndex===1?['Pt','Sa','Ça','Pe','Cu','Ct','Pa']:spanIndex===2?[1,8,15,22,days]:['00','06','12','18','24'];
 let svg='';
 for(let i=0;i<3;i++){
  const y=16+62*i,val=max-(max-min)*i/2;
  svg+=`<path d="M60 ${y}H302" stroke="#437571"/><text x="54" y="${y+4}" text-anchor="end">${fmt(val,Math.abs(val)>999?0:2)}</text>`;
 }
 ticks.forEach((t,i)=>{
  const frac=spanIndex===2?(t-1)/(days-1):i/(ticks.length-1);
  svg+=`<text x="${x(frac)}" y="165" text-anchor="middle">${t}</text>`;
 });
 pos.forEach(([a,b],i)=>{
  if(i&&(!spanIndex||+shiftDays(new Date(points[i-1].time),1)===points[i].time))
   svg+=`<path d="M${pos[i-1].join(' ')}L${a} ${b}" stroke="#d3f88a" stroke-width="2.5"/>`;
 });
 pos.forEach(([a,b],i)=>svg+=`<circle cx="${a}" cy="${b}" r="3.6" fill="#d3f88a"/>`);
 const [a,b]=pos[index];
 svg+=`<circle cx="${a}" cy="${b}" r="6" fill="#fff" stroke="#086960" stroke-width="2"/>`;
 pos.forEach(([a,b],i)=>svg+=`<circle cx="${a}" cy="${b}" r="10" fill="transparent" onclick="pickPoint(${i})"/>`);
 return `<svg class="trend" viewBox="0 0 320 177" role="img" aria-label="Zamana göre ölçüm değişimi. Değerler aşağıdaki listede.">${svg}</svg>`;
}
function pickPoint(i){selectedPoint=Number(i);render();}
function analysisView(list){
 const {start,end}=bounds(anchor,spanIndex);
 const title=spanIndex===2?start.toLocaleDateString('tr-TR',{month:'long',year:'numeric'}):
  spanIndex===1?dateLabel(start)+' – '+dateLabel(shiftDays(end,-1),true):dateLabel(start,true);
 if(!active().rf&&metric===2)metric=0;
 const pts=pointsFor(list,start,end,spanIndex,metric);
 const i=selectedPoint>=0&&selectedPoint<pts.length?selectedPoint:pts.length-1;
 const p=pts[i],pretty=v=>metric?temperature(v):frequency(v);
 const label=t=>spanIndex?dateLabel(new Date(t)):new Date(t).toLocaleTimeString('tr-TR');
 const controls=`<h1>Analiz</h1><p>${esc(active().name)} · ${mode()} · ${pts.reduce((n,q)=>n+q.n,0)} ölçüm</p>
 <div class="ranges">${['Günlük','Haftalık','Aylık'].map((t,j)=>btn(t,'showPeriod('+j+')',spanIndex===j?'':'cancel')).join('')}</div>
 <div class="period"><button aria-label="Önceki dönem" onclick="showPeriod(spanIndex,-1)">‹</button>
 <button aria-label="${title}, bugüne dön" onclick="showPeriod(spanIndex,2)">${title}</button>
 <button aria-label="Sonraki dönem" onclick="showPeriod(spanIndex,1)" ${end>Date.now()?'disabled':''}>›</button></div>
 <select aria-label="Gösterge" onchange="metric=this.selectedIndex;pickPoint(-1)">${['Rezonans frekansı','Hazne sıcaklığı','RF kartı sıcaklığı'].slice(0,active().rf?3:2).map((s,j)=>'<option '+(metric===j?'selected':'')+'>'+s+'</option>').join('')}</select>`;
 if(!p)return controls+`<section><h2>Bu dönemde veri yok</h2><p>${list.length?'Başka bir dönem seçin.':'Bu profilde ve modda ilk ölçümünüzü yapın.'}</p>
 ${list.length?btn('Son ölçüme git','anchor=new Date('+Math.max(...list.map(r=>r.time))+');showPeriod()'):btn('Ölçüme dön',"visit('home')")}</section>`;
 return controls+`<section class="hero chart">
 <small>${label(p.time)} · ${spanIndex?'Gün ortalaması ('+p.n+')':'Tek ölçüm'}</small>
 <div class="big">${pretty(p.v)}</div>
 <small>${metric?'Sıcaklık ('+active().temp+')':'Dönemin ilk noktasına göre fark (Hz)'}</small>
 ${trendChart(pts,start,end,i)}</section>
 <select aria-label="Grafikte bir değer seç" onchange="pickPoint(this.value)">${pts.map((q,j)=>'<option value="'+j+'" '+(j===i?'selected':'')+'>'+label(q.time)+' · '+pretty(q.v)+'</option>').join('')}</select>
 ${metric?'':baselineNote(list,p.time,p.v)}
 <small>Boş günler hesaba katılmaz. Grafikteki noktaya dokunarak değeri inceleyin. Bu veriler tanı amaçlı kullanılamaz.</small>`;
}
