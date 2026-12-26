"use strict";
// The database key never changes, even when a user renames the profile.
const personal = JSON.parse(localStorage.userProfiles || 'null') ||
  [{id:'Profil 1',name:'Profil 1',compare:1,unit:'MHz',temp:'°C',curve:true,rf:true}];
const active = () => personal.find(p=>p.id===cfg.profile) || personal[0];
cfg.profile=active().id;
let creating=false;
function selectProfile(index){
 if(busy)return;
 cfg.profile=personal[index].id;
 current=null;
 persist();
 visit('home');
}
function editProfile(isNew){
 creating=isNew;
 visit('edit');
}
function saveProfile(){
 const name=$('nickname').value.trim().replace(/\s+/g,' ');
 if(!name)return notify('Bir profil adı yazın.');
 if(personal.some(p=>(creating||p.id!==cfg.profile)&&p.name.toLocaleLowerCase('tr')===name.toLocaleLowerCase('tr')))
  return notify('Bu ad kullanılıyor. Başka bir ad seçin.');
 const entry={
  id:creating?'u-'+Date.now()+'-'+Math.random().toString(36).slice(2):cfg.profile,
  name,compare:Number($('compare').value),unit:$('unit').value,temp:$('temp').value,
  curve:$('curve').checked,rf:$('rf').checked
 };
 const index=creating?personal.length:personal.indexOf(active());
 personal[index]=entry;
 localStorage.userProfiles=JSON.stringify(personal);
 selectProfile(index);
 notify('Profil kaydedildi.');
}
function profileView(){
 if(page==='profile')return `<h1>Profiller</h1><p>Ölçüm yapacak kişiyi seçin.</p>
 <section class="hero"><div class="tag">ETKİN PROFİL</div><h1>${esc(active().name)}</h1>
 <p>${active().unit} · ${active().temp} · ${compareText(active().compare)}</p>
 ${btn('Profili düzenle','editProfile(false)')}</section>
 ${personal.map((p,i)=>p===active()?'':card('profile',esc(p.name),'Bu profile geç','selectProfile('+i+')')).join('')}
 ${btn('+ Yeni profil','editProfile(true)')}
 <p class="hint">Profiller bu telefonda saklanır. Telefona erişen herkes profiller arasında geçiş yapabilir.</p>`;
 const p=creating?{name:'',compare:1,unit:'MHz',temp:'°C',curve:true,rf:true}:active();
 return `<h1>${creating?'Yeni profil':'Profili düzenle'}</h1>
 <section class="editor">
 <label>Profil adı<input id="nickname" type="text" maxlength="24" placeholder="Ad veya takma ad" value="${esc(p.name)}"></label>
 <label>Karşılaştırma<select id="compare">${[1,5,0].map(n=>'<option value="'+n+'" '+(p.compare===n?'selected':'')+'>'+compareText(n)+'</option>').join('')}</select></label>
 <div class="row"><label>Frekans<select id="unit">${options(['MHz','kHz'],p.unit)}</select></label>
 <label>Sıcaklık<select id="temp">${options(['°C','°F'],p.temp)}</select></label></div>
 <label><input type="checkbox" id="curve" ${p.curve?'checked':''}>Ölçüm eğrisini göster</label>
 <label><input type="checkbox" id="rf" ${p.rf?'checked':''}>RF kartı sıcaklığını göster</label>
 </section><p>Tercihler yalnızca sonuç görünümünü ve geçmişi etkiler.</p>
 ${btn('Kaydet','saveProfile()')}${btn('Vazgeç',"visit('profile')",'cancel')}`;
}
function compareText(n){
 return n===1?'Önceki ölçüm':n===5?'Önceki 5 ölçümün ortalaması':'Karşılaştırma kapalı';
}
function frequency(hz){
 return active().unit==='MHz'?fmt(hz/1e6,6)+' MHz':fmt(hz/1e3,3)+' kHz';
}
function temperature(c){
 return active().temp==='°F'?fmt(c*1.8+32)+' °F':fmt(c)+' °C';
}
function comparison(r,list){
 const count=active().compare;
 if(!count)return '';
 const prior=list.filter(x=>x.time<r.time && x.profile===r.profile && x.source===r.source &&
   x.slot===r.slot && x.top===r.top && Number.isFinite(x.fr))
   .sort((a,b)=>b.time-a.time).slice(0,count);
 if(prior.length<count)return '<p class="hint">'+compareText(count)+' için '+(count-prior.length)+' eski kayıt daha gerekli.</p>';
 const ref=prior.reduce((s,x)=>s+x.fr,0)/count;
 const delta=Math.round((r.curves[0].params.fr-ref)*100)/100;
 return `<section class="delta"><small>${compareText(count)} · ${frequency(ref)}</small>
 <div class="row">Frekans farkı <strong>${delta>0?'+':''}${fmt(delta)} Hz</strong></div></section>`;
}
