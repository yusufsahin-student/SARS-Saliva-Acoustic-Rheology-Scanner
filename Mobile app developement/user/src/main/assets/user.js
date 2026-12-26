"use strict";
cfg.hs = [1];
cfg.scenario = 'Yapay Tükürük 1x';
let diagnostic = '', problem = '';
function logEvent(kind,message){ console.info(kind,message); }
const paths = {
 analysis:'M3 3v18h18M6 15l5-6 4 3 6-8',
 profile:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
 mark:'M4 12v4M9 6v13M15 4v13M20 8v4',
 home:'M3 13h5l3-9 3 16 3-10 2 3h3',
 connection:'M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
 history:'M3 5v6h6M3 11a9 9 0 1 1 2 7M12 7v5l3 2',
 next:'M5 12h14m-6-6 6 6-6 6',
 temp:'M10 5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0zM12 10v7'
};
const ico=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>';
const demo=()=>cfg.source==='Demo';
const mode=()=>demo()?'Demo':'Cihaz';
const ready=()=>usb==='Bağlı' && freshPair() && !latestPair.test;
const stampText=t=>new Date(t).toLocaleString('tr-TR',{day:'2-digit',month:'long',hour:'2-digit',minute:'2-digit',second:'2-digit',year:'numeric'});
const wave='<svg class="wave" viewBox="0 0 160 160">'+Array.from({length:19},(_,i)=>'<ellipse cx="89" cy="78" rx="'+(21+i*3)+'" ry="'+(8+i*3)+'" transform="rotate('+(-60+i*3)+' 89 78)"/>').join('')+'</svg>';
const card=(icon,title,text,action)=>btn('<i class="tile">'+ico(icon)+'</i><span>'+title+'<small>'+text+'</small></span>'+ico('next'),action,'card');
const navItems={home:'Ölçüm',connection:'Bağlantılar',analysis:'Analiz',history:'Geçmiş',profile:'Profil'};
function visit(p){
 if(busy)return;
 if(p==='analysis'){anchor=new Date();selectedPoint=-1;metric=0;}
 problem='';temps=[];page=p;render();window.scrollTo(0,0);
}
goBack=()=>visit(page==='result'?'history':page==='edit'?'profile':'home');
function changeMode(){
 cfg.source=demo()?'Donanım':'Demo';persist();visit(demo()?'home':'connection');
}
function openRecord(i){
 current=rows().filter(r=>r.source===cfg.source).map(r=>r.id)[i];
 current=read(current);visit('result');
}
function content(){
 if(page==='profile'||page==='edit')return profileView();
 const list=rows().filter(r=>r.source===cfg.source);
 const start=demo()||ready();
 if(page==='analysis')return analysisView(list);
 if(page==='home')return `<section class="hero">${wave}<div class="tag">${demo()?'DEMO MODU':'CİHAZ MODU'}</div>
 <h1>${demo()?'İlk ölçümü<br>deneyin':'Yeni ölçüm'}</h1>
 <p>${demo()?'Cihaz gerekmez. Örnek verilerle ölçüm adımlarını öğrenin.':'NanoVNA ve sıcaklık sensörlerini birlikte kullanın.'}</p>
 ${btn((demo()?'Demoyu başlat':start?'Ölçüme başla':'Cihazları bağla')+ico('next'),start?"visit('prep')":"visit('connection')")}</section>
 <div class="sub">Hızlı erişim</div>
 ${card('connection',demo()?'Cihazla ölçüm':'Bağlantılar','NanoVNA-H ve TART-TEMP',demo()?'changeMode()':"visit('connection')")}
 ${card('history','Ölçüm geçmişi',list.length?list.length+' kayıt · '+mode():'Henüz kayıt yok',"visit('history')")}
 <small>${disclaimer}.</small>`;
 if(page==='connection')return `<h1>Bağlantılar</h1>
 ${demo()?'<p>Şu an demo modundasınız.</p>'+btn('Cihaz moduna geç','changeMode()'):`
 <p>Her iki cihazı da bağlayın. Ardından sıcaklık değerlerini kontrol edin.</p>
 <section><h2>01　NanoVNA-H</h2><p>USB veri kablosu ve OTG adaptörü kullanın. USB erişimine izin verin.</p>
 <div class="row">USB <b>${esc(usb)}</b></div>
 ${usb==='Bağlı'?btn('USB bağlantısını kes','Tart.closeUsb()','soft'):btn('USB ile bağlan','Tart.usb()')}</section>
 <section><h2>02　TART-TEMP</h2><p>Bluetooth’u açın ve yakındaki cihazlara erişime izin verin.</p>
 <div class="row">Bluetooth <b>${esc(ble)}</b></div>
 <p id="pair"></p>
 ${ble==='Bağlı'?btn('Bluetooth bağlantısını kes','Tart.closeBle()','soft'):btn('Sensörü bul','Tart.ble()')}</section>
 <button id="continue" disabled onclick="visit('prep')">Ölçüme geç</button>`}`;
 if(page==='prep')return `<div class="sub">01 / 02　•　${mode()}</div><h1>Ölçüme hazırlık</h1>
 <p>${demo()?'Bu adımları denemek için kutuları işaretleyin. Gerçek numune gerekmez.':'10 MHz sensörü CH0’a bağlayın. S11 kalibrasyonu 0 numaralı yuvada olmalı.'}</p>
 <section>${['Sensör yüzeyi temiz.','Numune yerinde ve kabarcık yok.','Ölçüm düzeneği sabit.'].map(t=>'<label><input type="checkbox" onchange="tick()">'+t+'</label>').join('')}</section>
 <section><h2>Sıcaklık kontrolü</h2><p id="status"></p></section>
 <p id="problem" role="alert">${esc(problem)}</p>
 <button id="run" disabled onclick="measure()">Ölçümü başlat</button>`;
 if(page==='reading')return '<h1>Ölçülüyor…</h1><p id="progress"></p><progress></progress>';
 if(page==='history')return `<h1>Ölçüm geçmişi</h1><p>${esc(active().name)} · ${mode()} · ${list.length} kayıt</p>${list.map((r,i)=>card('home',frequency(r.fr),stampText(r.time),'openRecord('+i+')')).join('')||'<section>Bu modda henüz ölçüm yok.</section>'}${btn('Ana sayfaya dön',"visit('home')",'soft')}`;
 const r=current,c=r.curves[0],values=c.raw.map(p=>adm(p,r.top)[0]),lo=Math.min(...values),range=Math.max(...values)-lo;
 const points=values.map((v,i)=>i*3+','+(92-84*(v-lo)/range)).join(' ');
 return `<div class="sub">02 / 02　•　${mode()} kaydı</div><h1>Ölçüm sonucu</h1><p>${esc(active().name)} · ${stampText(r.time)}</p>
 ${reference(list,r.time).value?baselineNote(list,r.time,c.params.fr):''}
 <section class="hero"><div class="tag">REZONANS FREKANSI</div><div class="big">${frequency(c.params.fr)}</div>
 ${active().curve?`<svg class="trace" viewBox="0 0 300 100" aria-label="İletkenlik eğrisi"><polyline points="${points}"/></svg>
 <div class="row"><small>${frequency(c.raw[0][0])}</small><small>${frequency(c.raw.at(-1)[0])}</small></div>`:''}</section>
 ${comparison(r,list)}
 <section><div class="row rule">Hazne <strong>${temperature(r.temperature[0])}</strong></div>${active().rf?`<div class="row">RF kartı <strong>${temperature(r.temperature[1])}</strong></div>`:''}</section>
 <p>${demo()?'Örnek verilerle oluşturuldu. ':''}Bu kayıt telefonda saklanır.</p>${btn('Değişimi incele',"reviewWeek()",'soft')}${btn('Yeni ölçüm',"visit('home')")}`;
}
function tick(sampleTime=false){
 if($('pair'))$('pair').textContent=freshPair()?latestPair.test?'Test verisi kabul edilmez.':latestPair.values.map(v=>fmt(v)+' °C').join(' / '):'İki sıcaklık değeri bekleniyor.';
 if($('continue'))$('continue').disabled=!ready();
 if(page!=='prep')return;
 if(!demo()&&sampleTime){
  const now=Date.now();
  temps=ready()?temps.filter(p=>now-p[0]<=16500).concat([[now,latestPair.values[0]]]):[];
 }
 $('status').textContent=demo()?'Demo için sıcaklıklar hazır.':!ready()?'Bağlantılar ekranından iki cihazı kontrol edin.':fmt(sample)+' °C · '+(stable()?'Kararlı':'15 saniye boyunca kararlı sıcaklık bekleniyor.');
 $('run').disabled=(!demo()&&(!ready()||!stable()))||document.querySelectorAll('input:checked').length!==3;
}
async function measure(){
 if(busy||page!=='prep')return;
 tick();if($('run').disabled)return;
 busy=true;page='reading';render();
 try{
  const r=await acquire('Numune',loads[cfg.scenario]);
  if(r.source!==cfg.source)throw Error('Veri kaynağını kontrol edin.');
  save(r);current=r;page='result';
 }catch(e){problem=e.message;page='prep';temps=[];}
 finally{busy=false;render();window.scrollTo(0,0);}
}
function render(){
 document.body.dataset.page=page;
 document.querySelector('header').innerHTML='<b class="logo">'+ico('mark')+'TART User</b>'+(busy?'':btn(demo()?'Demo → Cihaz':'Cihaz → Demo','changeMode()','pill'));
 document.querySelector('main').innerHTML=(['home','prep'].includes(page)?btn(ico('profile')+'<span>'+esc(active().name)+'</span>'+ico('next'),"visit('profile')",'person'):'')+content();
 document.querySelector('nav').innerHTML=busy?'':Object.entries(navItems).map(([k,v])=>btn(ico(k)+v,"visit('"+k+"')",(page===k||(page==='edit'&&k==='profile'))?'active':'')).join('');
 tick();
}
setInterval(()=>tick(true),1000);
render();

function reviewWeek(){
 anchor=new Date(current.time);
 metric=0;
 spanIndex=1;
 page='analysis';
 const {start,end}=bounds(anchor,1);
 const matches=rows().filter(r=>r.source===cfg.source);
 selectedPoint=pointsFor(matches,start,end,1,0).findIndex(q=>q.time===+dayStart(anchor));
 render();
 window.scrollTo(0,0);
}
