
'use strict';
const Loans={refresh:loanRefresh,reminders:loanReminders,view:loanView,pay:loanPay};
const M=Mortgage,plans=new Map(),loanBy=id=>D.loans.find(l=>l.id===id),paid=l=>D.tx.filter(t=>t.loanId===l.id&&!t.pending&&!t.loanAdjustment);
function loanRefresh(){
 plans.clear();
 for(const l of D.loans){
  const p=propById(l.propertyId);if(!p)continue;
  let plan;try{plan=M.plan(l,paid(l),todayISO());plans.set(l.id,plan)}catch(e){plans.set(l.id,{error:e.message,rows:[],postings:[],checks:[]});continue}
  if(l.closed)continue;
  for(const x of plan.rows)if(!x.actual&&x.date>=l.track&&x.amount>0){
   const duplicate=legacyPayments(p,l,x).length>0||D.recurring.some(r=>r.active!==false&&r.propertyId===p.id&&r.category==='Kredi'&&(!r.start||r.start<=x.date.slice(0,7))&&(!r.end||r.end>=x.date.slice(0,7)));
   D.tx.push({id:`mt_${l.id}_${x.date}`,loanId:l.id,due:x.date,date:x.scheduled||x.date,type:'out',propertyId:p.id,currency:p.currency,category:'Kredi',amount:x.amount,possibleDuplicate:duplicate,interestVerified:false,interest:x.interest,principal:x.principal,desc:`${l.name} · ${x.i+1}/${l.n}`,pending:true});}
 }
}
function loanReminders(today,end){
 return D.loans.flatMap(l=>{
  const p=propById(l.propertyId);if(!p)return [];
  const result=M.reminders(l,plans.get(l.id)?.rows||[],today,end).map(({id,tarih,row})=>({id,tarih,metin:`${p.name} · ${l.name} · ${fmtMoney(row.amount,p.currency)} · ${L('Ödeme onaylanmadı. Vade','Payment unconfirmed. Due')} ${fmtDate(row.scheduled||row.date)}`}));
  if(l.notify&&!l.closed){for(const e of l.events.filter(e=>['rate','bank'].includes(e.kind))){for(const n of [3,0]){const d=M.shift(e.date,-n);if(d>=today&&d<=end)result.push({id:'change:'+l.id+':'+e.kind+':'+e.date+':'+n,tarih:d,metin:p.name+' · '+(e.kind==='rate'?mt('Faiz değişikliği|Rate change'):mt('Taksit değişikliği|Payment change'))+' · '+fmtDate(e.date)+' · '+(e.kind==='rate'?e.value+'%':fmtMoney(e.value,p.currency))})}}if(l.fixedUntil&&M.valid(l.fixedUntil))for(const n of [30,7,0]){const d=M.shift(l.fixedUntil,-n);if(d>=today&&d<=end)result.push({id:'fixed:'+l.id+':'+n,tarih:d,metin:p.name+' · '+mt('Sabit faiz bitişi|Fixed rate ends')+' · '+fmtDate(l.fixedUntil)})}}
  if(l.notify&&!l.closed&&l.packageFee>0&&M.valid(l.feeFirst)){for(let i=0;i<110;i++){const due=M.month(l.feeFirst,i*12);if(due>end)break;const when=M.shift(due,l.delay);if(when>=today&&when<=end&&!l.events.some(e=>e.kind==='fee'&&Math.abs(Date.parse(e.date)-Date.parse(due))<=30*864e5))result.push({id:'loanfee:'+l.id+':'+due,tarih:when,metin:p.name+' · '+mt('Paket ücreti kontrolü|Check annual package fee')+' · '+fmtMoney(l.packageFee,p.currency)})}}return result;
 });
}
const ml=k=>document.getElementById('ml_'+k),mv=k=>ml(k).value,mn=k=>Number(mv(k)),mt=s=>{const [a,b]=s.split('|');return L(a,b||a)};
function field(k,label,v='',type='number'){
 const opts=typeof type==='object';
 return `<label class="fld"><span>${mt(label)}</span>${opts?`<select id="ml_${k}" class="sel">${Object.entries(type).map(([key,x])=>`<option value="${esc(key)}" ${key===v?'selected':''}>${esc(mt(x))}</option>`).join('')}</select>`:`<input class="inp" id="ml_${k}" value="${esc(v)}" type="${type}" ${type==='number'?'step="any" min="0"':''}>`}</label>`;
}
const mb=(k,t,c='')=>`<button type="button" class="btn ${c}" id="ml_${k}">${mt(t)}</button>`,ms=(a,b)=>`<div class="spread mlstat"><span>${mt(a)}</span><strong>${b}</strong></div>`,mc=(k,fn)=>{ml(k).onclick=async e=>{const b=e.currentTarget;b.disabled=true;try{await fn()}catch(err){toast(err.message,5000)}finally{b.disabled=false}}};
function loanView(){
 const p=propById(S.propOpen);if(!p){S.view='kayit';return render()}
 const loans=D.loans.filter(l=>l.propertyId===p.id),money=n=>fmtMoney(n,p.currency);
 $('#view').innerHTML=`<div class="spread">${mb('back','‹ '+esc(p.name))}<h2>Mortgage</h2></div>`+loans.map(l=>{
  const z=plans.get(l.id);if(z.error)return '<section class="card"><h3>'+esc(l.name)+'</h3><p class="late">'+esc(z.error)+'</p><div class="row">'+mb('edit'+l.id,'Düzenle|Edit')+mb('event'+l.id,'Hareketler|Events')+'</div></section>';const rows=z.rows,a=paid(l),sum=k=>money(a.reduce((s,t)=>s+t[k],0)),next=rows.find(x=>!x.actual&&x.date>=l.track&&x.amount),last=rows.filter(x=>x.actual).at(-1),pct=Math.round(100*a.length/l.n);
  return `<section class="card mlcard"><div class="mlhero"><div class="spread"><strong>${esc(l.name)}</strong><span>${l.closed?mt('Arşiv|Archived'):l.kind==='Fixed'?mt('Sabit|Fixed'):mt('Değişken|Variable')} · ${loanChanges(l).currentRate?.value??l.rate}%</span></div>
   <small>${mt('Güncel tahmini borç|Estimated current debt')}</small><h2>${money(z.snapshot?.balance??last?.balance??l.balance)}</h2>
   <progress value="${pct}" max="100"></progress><div class="spread">${a.length} / ${l.n} ${mt('onaylandı|confirmed')}<span>${pct}%</span></div></div>
   ${loanChangeSummary(p,l)}${!l.closed&&next?ms('Sıradaki açık taksit|Next open payment',`${fmtDate(next.scheduled||next.date)} · ${money(next.amount)}`):''}
   ${ms('Kayıtlı faiz payı|Recorded interest portion',sum('interest'))+ms('Ödenen anapara|Principal paid',sum('principal'))+ms('Toplam ödeme|Payments',sum('amount'))+ms('Son vade|Last due',fmtDate(rows.at(-1)?.date||l.first))+ms('Tahmini kalan borç · plan sonu|Projected residual',money(z.remaining))+ms('Offset tasarrufu · tahmin|Estimated offset savings',money(z.saved))}
   ${ms('Bugüne kadar tahmini kesilen faiz|Estimated interest charged to date',money(z.snapshot?.interest||0))}${l.method==='daily'?ms('Faiz kesintisi · doğrulanmış|Verified interest postings',money(z.postings.filter(x=>x.verified&&x.date<=todayISO()).reduce((n,x)=>n+x.amount,0))):''}${D.tx.some(t=>t.loanId===l.id&&t.pending&&t.possibleDuplicate)?'<p class="late small">'+mt('Mevcut giderle eşleşebilecek taksit var. Ödeme planında kontrol edin.|Possible duplicate expense; reconcile in schedule.')+'</p>':''}${loanAnalytics(l,p,z)}
   <div class="row">${mb('plan'+l.id,'Ödeme planı|Schedule','primary')+mb('event'+l.id,'Faiz, offset ve hareketler|Rates, offset & events')+mb('edit'+l.id,'Düzenle|Edit')+mb('sim'+l.id,'Simülasyon|Simulate')+mb('bulk'+l.id,'Geçmişi onayla|Confirm history')}</div></section>`;
 }).join('')+`<div class="card">${mb('add','+ Mortgage','primary')}<p class="small muted">${mt('Karma kredi için iki ayrı bölüm ekleyin. Ödenen tutarlar yalnızca onaylı kayıtları içerir.|Use two loans for split rates. Paid totals only include confirmed entries.')}</p></div>`;
 mc('back',()=>{S.view='kayit';render()});mc('add',()=>loanEdit(p));
 for(const l of loans){if(ml('plan'+l.id))mc('plan'+l.id,()=>loanSchedule(p,l));mc('event'+l.id,()=>loanEvents(p,l));mc('edit'+l.id,()=>loanEdit(p,l));if(ml('sim'+l.id))mc('sim'+l.id,()=>loanSim(p,l));if(ml('bulk'+l.id))mc('bulk'+l.id,()=>loanBulk(p,l))}
}



function loanEdit(p,old){
 const au=p.currency==='AUD',start=todayISO(),money=n=>fmtMoney(n,p.currency);
 const l={repayMode:'direct',business:'none',monthlyBank:0,...(old||{id:uid(),propertyId:p.id,name:'Mortgage',start,first:au?M.shift(start,14):M.month(start,1),method:au?'daily':'monthly',kind:au?'Variable':'Fixed',freq:au?'fortnight':'monthly',n:au?780:120,delay:3,repeat:0,post:1,interval:14,other:15,track:start,notify:true,events:[],skip:0,grace:'compound',io:0,extra:0,offset:0,bank:0,before:0,opening:0,repayMode:au?'half':'direct',business:au?'sa':'none'})};
 const lock=old&&paid(l).length;
 const fields={
  name:['Banka / kredi|Bank / loan','text'],balance:['İlk anapara|Original principal'],kind:['Faiz türü|Rate type',{Fixed:'Sabit|Fixed',Variable:'Değişken|Variable'}],
  method:['Faiz dönemi|Interest basis',{monthly:'Aylık oran|Monthly rate',daily:'Yıllık · günlük /365|Annual · daily /365'}],rate:['Uygulanan faiz (%)|Applied rate (%)'],
  start:['Kredi başlangıcı|Loan start','date'],first:['İlk taksit tarihi|First payment date','date'],
  freq:['Ödeme sıklığı|Frequency',{monthly:'Aylık|Monthly',fortnight:'14 günde bir|Fortnightly',weekly:'Haftalık|Weekly',twice:'Ayda iki|Twice monthly',quarterly:'Üç aylık|Quarterly',yearly:'Yıllık|Yearly',custom:'Özel|Custom'}],
  n:['Ödemeli taksit sayısı|Payment count'],interval:['Ara (gün)|Interval (days)'],other:['İkinci gün (1–28)|Other day (1–28)'],post:['Faiz kesim günü (aylık)|Monthly interest posting day'],offset:['Başlangıç offset|Initial offset'],
  skip:['Ek erteleme ayı|Extra grace months'],grace:['Erteleme faizi|Grace interest',{compound:'Bileşik|Compound',simple:'Basit|Simple',free:'Faizsiz|None',manual:'Özel bakiye|Custom balance'}],opening:['Erteleme sonrası borç|After grace balance'],
  io:['İlk kaç taksit sadece faiz?|Interest-only payments'],bank:['Gerçek banka taksiti|Actual bank payment'],extra:['Her taksite ek|Extra per payment'],track:['Gider takibi başlangıcı|Track expenses from','date'],
  repayMode:['Fortnightly hesabı|Fortnightly method',{direct:'14 günlük amortisman|14-day amortization',half:'Aylık taksit ÷ 2|Monthly payment ÷ 2',annualized:'Aylık × 12 ÷ 26|Monthly × 12 ÷ 26'}],
  monthlyBank:['Sözleşmedeki aylık taksit|Contract monthly payment'],
  business:['İş günü kuralı|Business day rule',{none:'Takvim günü|Calendar days',weekend:'Hafta sonu → sonraki iş günü|Weekends → next business day',sa:'SA tatilleri ve hafta sonu|SA holidays and weekends'}],
  before:['Önceden (gün)|Days before'],delay:['Vade sonrası (gün)|Days after due'],repeat:['Tekrar (gün)|Repeat interval']
 };
 const group=(keys)=>`<div class="fields2">${keys.map(k=>field(k,fields[k][0],l[k],fields[k][1])).join('')}</div>`;
 openModal(`<div class="spread"><h3>Mortgage · ${esc(p.name)}</h3><span class="tag">${esc(p.currency)}</span></div><div class="mlform">
 <section class="formgroup"><h4>${mt('Kredi bilgileri|Loan details')}</h4>${group(['name','balance','kind','method','rate','start','first','freq'])}
 <div class="fields2">${field('termYears','Toplam vade (yıl)|Total term (years)',l.termMonths?l.termMonths/12:old?'':au?30:'')} ${field('n',fields.n[0],l.n)} </div>
 <div class="row">${mb('calcN','Vadeden taksit sayısı hesapla|Calculate count from term')}</div></section>
 <section class="formgroup"><h4>${mt('Ödeme planı|Repayment plan')}</h4>${group(['repayMode','monthlyBank','bank','offset','post','skip','grace','opening','track'])}
 <p class="muted small">${mt('Banka taksiti boşsa öneri kullanılır. 12 ay sonra ilk taksit için 11 ek erteleme ayı + 1 normal dönem. Offset taksiti azaltmaz, faizi azaltır.|Leave bank payment blank to use estimate. First payment after 12 months = 11 extra grace months + one regular cycle. Offset reduces interest only.')}</p></section>
 <details class="formgroup" ${l.method==='daily'?'open':''}><summary>${mt('Gelişmiş kredi ayarları|Advanced loan settings')}</summary>${group(['business','io','extra','interval','other'])}
 <div class="fields2">${field('refRate','Referans yıllık faiz (%)|Reference annual rate (%)',l.refRate??'')+field('discount','Faiz indirimi (puan)|Rate discount (points)',l.discount??'')+field('packageFee','Yıllık paket ücreti|Annual package fee',l.packageFee??'')+field('feeFirst','Sonraki paket ücreti tarihi|Next package fee date',l.feeFirst||'','date')}</div>
 <label class="fld" id="ml_holidayfield"><span>${mt('Ek tatiller (YYYY-AA-GG, boşlukla)|Additional holidays (YYYY-MM-DD, space separated)')}</span><textarea class="inp" id="ml_holidays" rows="2">${esc((l.holidays||[]).join(' '))}</textarea></label>
 <p class="small muted">${mt('SA seçeneği normal tam gün tatilleri hesaplar. Tek seferlik banka tatillerini burada ekleyin. Paket ücreti bilgi ve hatırlatma içindir; banka kesintisini Hareketler ekranında girin.|SA option models regular full-day holidays. Add one-off bank holidays here. Package fee is for information and reminders; enter posted fees under Events.')}</p></details>
 <section class="formgroup"><h4>${mt('Faiz ve taksit değişiklikleri|Rate & payment changes')}</h4>${old?loanChangeSummary(p,l):''}<div class="fields2">${field('futureRateDate','Yeni faiz tarihi|Rate effective date','','date')+field('futureRate','Yeni faiz (%)|New rate (%)','')+field('futureBankDate','Yeni taksit tarihi|Payment effective date','','date')+field('futureBank','Yeni taksit tutarı|New payment amount','')+field('fixedUntil','Sabit faiz bitiş tarihi|Fixed rate end',l.fixedUntil||'','date')}</div><p class="small muted">${mt('Faiz ve taksit tarihleri bağımsızdır. Bankanın bildirdiği yeni taksiti ayrı girin. Offset geçmişi isteğe bağlıdır.|Rate and payment dates are independent. Enter the bank’s new payment separately. Offset history is optional.')}</p></section>
 <details class="formgroup"><summary>${mt('Hatırlatmalar|Reminders')}</summary>
 <label class="mlcheck"><input id="ml_notify" type="checkbox" ${l.notify?'checked':''}> ${mt('Ödenmediyse hatırlat|Remind if unpaid')}</label>${group(['before','delay','repeat'])}<p class="muted small">${mt('Önceden 0 = kapalı. Vade sonrası 3 = 17’sindeki ödeme onaylanmadıysa 20’sinde uyarı. Tekrar 0 = bir defa.|Before 0 = off. After 3 = due on 17th, notify on 20th. Repeat 0 = once.')}</p></details>
 ${old?`<label class="mlcheck"><input id="ml_closed" type="checkbox" ${l.closed?'checked':''}> ${mt('Krediyi arşivle (gelecek planı durdur)|Archive loan (stop future plan)')}</label>`:''}
 <div id="ml_preview" class="mlpreview" aria-live="polite"></div><div class="row formfoot">${mb('cancel','Vazgeç|Cancel')+mb('save','Kaydet|Save','primary')}</div></div>`,root=>{
  if(lock)for(const k in fields)if(!['name','track','before','delay','repeat','repayMode','monthlyBank','business'].includes(k))ml(k).disabled=true;
  if(lock){for(const k of ['termYears','calcN','holidays'])ml(k).disabled=true}
  const read=()=>{
   const a={...l,closed:!!ml('closed')?.checked,notify:ml('notify').checked};
   for(const k in fields)a[k]=fields[k][1]?mv(k):mn(k);
   if(!mv('balance'))throw Object.assign(Error(mt('İlk anapara gerekli|Opening principal required')),{field:'balance'});
   if(!mv('rate'))throw Object.assign(Error(mt('Faizi girin (0 olabilir)|Enter a rate (0 is valid)')),{field:'rate'});
   if(a.method==='daily'){a.skip=0;a.grace='free'}
   else {a.business='none';a.repayMode='direct'}
   if(a.freq!=='fortnight')a.repayMode='direct';
   const years=mn('termYears');if(years){a.termMonths=Math.round(years*12)}else delete a.termMonths;
   for(const k of ['refRate','discount','packageFee']){if(mv(k)){a[k]=mn(k);if(!Number.isFinite(a[k])||a[k]<0)throw Object.assign(Error(mt('Değeri kontrol edin|Check value')),{field:k})}else delete a[k]}
   a.feeFirst=mv('feeFirst');if(a.feeFirst&&!M.valid(a.feeFirst))throw Object.assign(Error(mt('Ücret tarihi geçersiz|Invalid fee date')),{field:'feeFirst'});
   a.holidays=mv('holidays').trim().split(/[\s,;]+/).filter(Boolean);
   a.fixedUntil=mv('fixedUntil');if(a.fixedUntil&&(!M.valid(a.fixedUntil)||a.fixedUntil<a.start))throw Error(mt('Sabit faiz bitiş tarihi geçersiz|Invalid fixed rate end'));
   a.events=[...l.events];for(const [kind,dk,vk] of [['rate','futureRateDate','futureRate'],['bank','futureBankDate','futureBank']]){if(kind==='rate'&&a.kind!=='Variable')continue;const date=mv(dk),value=mv(vk);if(!date&&!value)continue;if(!M.valid(date)||date<todayISO()||date<a.start||value===''||!Number.isFinite(+value)||+value<0||kind==='bank'&&!(+value>0)||kind==='rate'&&+value>100)throw Error(mt('Yeni faiz/taksit tarihi ve tutarını kontrol edin.|Check scheduled rate/payment date and amount.'));const prior=a.events.find(e=>e.kind===kind&&e.date===date);a.events=a.events.filter(e=>!(e.kind===kind&&e.date===date));a.events.push({id:prior?.id||'scheduled-'+kind+'-'+date,kind,date,value:+value});}a.events.sort((a,b)=>a.date.localeCompare(b.date));
   return a;
  };
  let manualCount=!!old;
  function preview(e){
   if(e?.target===ml('n'))manualCount=true;
   if(e?.target===ml('termYears'))manualCount=false;
   const monthly=mv('method')==='monthly';
   if(monthly&&e?.target===ml('method'))ml('freq').value='monthly';
   if(!lock&&[ml('start'),ml('first')].includes(e?.target)&&monthly){
    const a=new Date(mv('start')),b=new Date(mv('first'));ml('skip').value=Math.max(0,12*(b.getUTCFullYear()-a.getUTCFullYear())+b.getUTCMonth()-a.getUTCMonth()-1);
   }
   for(const [k,show] of Object.entries({skip:monthly,grace:monthly,post:!monthly,business:!monthly,refRate:!monthly,discount:!monthly,interval:mv('freq')==='custom',other:mv('freq')==='twice',opening:monthly&&mv('grace')==='manual',repayMode:!monthly&&mv('freq')==='fortnight',monthlyBank:!monthly&&mv('freq')==='fortnight'&&mv('repayMode')!=='direct'}))ml(k).parentElement.hidden=!show;
   ml('holidayfield').hidden=monthly||mv('business')==='none';ml('futureRate').parentElement.hidden=ml('futureRateDate').parentElement.hidden=mv('kind')!=='Variable';ml('fixedUntil').parentElement.hidden=mv('kind')!=='Fixed';
   if(!lock&&!manualCount&&mv('termYears')&&[ml('termYears'),ml('freq'),ml('start'),ml('first'),ml('interval'),ml('other')].includes(e?.target)){try{const a=read();ml('n').value=M.count(a,a.termMonths)}catch{}}
   $$('.mlform [aria-invalid]',root).forEach(i=>{i.removeAttribute('aria-invalid');i.parentElement.querySelector('.field-error')?.remove()});
   try{
    const a=read(),z=M.plan(a,paid(l));
    ml('preview').innerHTML=ms('Bağımsız hesaplanan taksit|Independently calculated payment',money(z.suggested))+(a.freq==='fortnight'&&a.repayMode!=='direct'?ms('Hesaplanan aylık sözleşme taksiti|Calculated monthly contract payment',money(z.monthlySuggested)):'')+(a.bank?ms('Banka − hesap|Bank − estimate',money(a.bank-z.suggested)):'')+ms('Sözleşme son taksit tarihi|Last scheduled payment',fmtDate(M.due(a,a.n-1)))+ms('Tahmini bitiş|Projected payoff date',fmtDate(z.rows.at(-1)?.scheduled||a.first))+ms('Plan sonu bakiye|Residual',money(z.remaining));
    if(a.refRate!==undefined&&a.discount!==undefined&&Math.abs(a.refRate-a.discount-a.rate)>.005)ml('preview').innerHTML+='<p class="late small">'+mt('Referans faiz − indirim, uygulanan faizle uyuşmuyor.|Reference less discount differs from applied rate.')+'</p>';
   }catch(err){
    const field=err.field&&ml(err.field);
    if(field&&!field.parentElement.hidden){field.setAttribute('aria-invalid','true');const note=document.createElement('small');note.className='field-error';note.textContent=err.message.split(' / ')[I18N.lang==='en'?1:0]||err.message;field.parentElement.append(note)}
    ml('preview').textContent=err.message.split(' / ')[I18N.lang==='en'?1:0]||err.message;
   }
  }
  $('.mlform',root).oninput=preview;preview();
  mc('calcN',()=>{const a=read();ml('n').value=M.count(a,a.termMonths);manualCount=false;preview()});
  mc('cancel',requestCloseModal);
  mc('save',async()=>{
   const a=read();M.check(a);M.plan(a,paid(l));if(lock&&(a.repayMode!==l.repayMode||a.business!==l.business||a.monthlyBank!==l.monthlyBank)&&!confirmHistory(l,l.start))return;
   if(!old&&D.recurring.some(r=>r.propertyId===p.id&&r.active!==false&&r.category==='Kredi'&&(!r.end||r.end>=a.track.slice(0,7))))throw Error(mt('Çift gideri önlemek için eski kredi tekrarına bitiş ayı girin.|Set an end month on the existing repayment first.'));
   await save('loans',a);closeModal();render();
  });
 });
}


function loanSchedule(p,l){
 const z=plans.get(l.id),money=n=>fmtMoney(n,p.currency),rows=z.rows;
 openModal(`<div class="spread"><h3>${esc(l.name)}</h3>${mb('exit','Kapat|Close')}</div>
 <div class="row">${mb('excel','Excel')}${mb('bulkSchedule','Geçmişi onayla|Confirm history')}${field('filter','Görünüm|View','all',{all:'Tümü|All',interest:'Faiz|Interest',principal:'Anapara|Principal',amount:'Taksit|Payment'})}</div>
 <div class="mlscroll"><table id="ml_table"><thead><tr>${['Vade|Due','Taksit|Payment','Faiz|Interest','Anapara|Principal','Bakiye|Balance'].map(x=>`<th>${mt(x)}</th>`).join('')}</tr></thead><tbody></tbody></table></div><p class="small">${mt('✓ Onaylı · Diğer satırlar tahmin. Ödemeyi kaydetmek için vadesi gelen satıra dokunun.|✓ Confirmed · Other rows are estimates. Tap a due payment to record it.')}</p>`,root=>{
  function draw(){
   const f=mv('filter'),keys=['amount','interest','principal','balance'];
   $$('th',root).forEach((h,i)=>h.hidden=i>0&&i<4&&f!=='all'&&keys[i-1]!==f);
   $('tbody',root).innerHTML=rows.map(x=>`<tr><td><button class="btn" data-payloan="${x.i}" ${(x.scheduled||x.date)>todayISO()||!x.amount?'disabled':''}>${x.actual?(x.actual.interestVerified===true?'✓ ':'≈ '):''}${fmtDate(x.scheduled||x.date)}</button></td>${keys.filter(k=>f==='all'||k===f||k==='balance').map(k=>`<td>${money(x[k])}</td>`).join('')}</tr>`).join('');
   $$('[data-payloan]',root).forEach(b=>b.onclick=()=>{const x=rows[+b.dataset.payloan];loanPay(x.actual||{loanId:l.id,due:x.date,id:`mt_${l.id}_${x.date}`,pending:true})});
  }
  draw();ml('filter').onchange=draw;const active=rows.find(r=>!r.actual&&r.date>=l.track);if(active){const target=$('[data-payloan="'+active.i+'"]',root);if(target)target.closest('.mlscroll').scrollTop=Math.max(0,target.offsetTop-120)}mc('exit',closeModal);
  mc('bulkSchedule',()=>loanBulk(p,l));mc('excel',()=>{
   const w=new MiniXLSX.Workbook(),s=w.addSheet('Mortgage');
   [['Due','Payment','Interest','Principal','Balance','Confirmed','Paid date','Expected','Rate %','Offset'],...rows.map(x=>[x.date,x.amount,x.interest,x.principal,x.balance,x.actual?(x.actual.interestVerified===true?'Verified':'Paid, estimated interest'):'No',x.actual?.date||'',x.expected,x.rate,x.off])].forEach((r,i)=>r.forEach((v,j)=>s.set(MiniXLSX.col(j+1)+(i+1),v,i?typeof v==='number'?MiniXLSX.S.moneyIn:MiniXLSX.S.text:MiniXLSX.S.header)));
   const audit=w.addSheet('Interest postings');
   [['Cycle','Posted date','Estimated interest','Recorded / projected interest','Verified','Difference'],...z.postings.map(x=>[x.cycle,x.date,x.estimate,x.amount,x.verified?'Yes':'No',x.amount-x.estimate])].forEach((r,i)=>r.forEach((v,j)=>audit.set(MiniXLSX.col(j+1)+(i+1),v,i?typeof v==='number'?MiniXLSX.S.moneyIn:MiniXLSX.S.text:MiniXLSX.S.header)));
   const checks=w.addSheet('Balance checks');[['Date','Estimated','Bank','Difference'],...z.checks.map(x=>[x.date,x.estimate,x.actual,x.diff])].forEach((r,i)=>r.forEach((v,j)=>checks.set(MiniXLSX.col(j+1)+(i+1),v,i?typeof v==='number'?MiniXLSX.S.moneyIn:MiniXLSX.S.text:MiniXLSX.S.header)));
   return deliver(w.toBlob(),'Mortgage.xlsx');
  });
 });
}



const historicalLoanCategories=new Set(['Kredi','Kredi Anapara','Kredi Faizi']);
function legacyPayments(p,l,x){
 const date=x.scheduled||x.date;
 return D.tx.filter(t=>!t.loanId&&!t.pending&&t.type==='out'&&t.propertyId===p.id&&historicalLoanCategories.has(t.category)&&Math.abs(M.round(t.amount-x.amount))<.02&&Math.abs(Date.parse(t.date)-Date.parse(date))<=7*864e5&&!t.sharedId)
}
function paymentRecord(p,l,x,t,{date,amount,interest,fx,verified,legacy}){
 let rec={...(legacy||t),id:(legacy||t).id,loanId:l.id,due:x.date,propertyId:p.id,currency:p.currency,type:'out',category:'Kredi',desc:`${l.name} · ${x.i+1}/${l.n}`,date,amount,interest,principal:M.round(amount-interest),interestVerified:verified,expected:x.expected,estimate:x.estInterest,pending:false,deleted:false,confirmedBy:who(),rate:fx||null,rateManual:!!fx,rateEst:false,rateDate:fx?date:'',rateSource:fx?'Elle':'',updatedAt:Date.now()};
 if(legacy)rec={...rec,rate:legacy.rate,rateManual:legacy.rateManual,rateEst:legacy.rateEst,rateDate:legacy.rateDate,rateSource:legacy.rateSource,linkedLegacy:true,previousCategory:legacy.category};
 if(!t.pending&&t.id===rec.id&&!legacy)rec.history=[...(t.history||[]),{date:t.date,amount:t.amount,interest:t.interest,interestVerified:t.interestVerified,at:t.updatedAt}];
 return rec;
}
function loanBulk(p,l){
 const rows=plans.get(l.id).rows;
 openModal(`<h3>${mt('Geçmiş taksitleri onayla|Confirm historical payments')}</h3><p>${mt('Yalnız gerçekten ödediğiniz dönemleri seçin. Faiz payı tahmini olarak etiketlenir. Eski kredi kayıtları varsa eşleştirilir; belirsiz satırlar beklemede kalır.|Select only payments actually made. Interest is marked estimated. Matching legacy entries are reused; ambiguous rows stay open.')}</p><div class="fields2">${field('fromDate','İlk vade|First due',l.track,'date')+field('toDate','Son vade|Last due',todayISO(),'date')}</div><div id="ml_bulkinfo" class="mlpreview"></div><div class="row">${mb('exit','Vazgeç|Cancel')+mb('bulkApply','Onayla|Confirm','primary')}</div>`,root=>{
  const preview=()=>{
   const from=mv('fromDate'),to=mv('toDate');
   if(!M.valid(from)||!M.valid(to)||from>to||to>todayISO())throw Error(mt('Tarih aralığını kontrol edin|Check date range'));
   const open=rows.filter(x=>!x.actual&&x.amount>0&&x.date>=from&&(x.scheduled||x.date)<=to);
   const chosen=new Set(),records=[],skipped=[];
   for(const x of open){
    const date=x.scheduled||x.date,match=legacyPayments(p,l,x),recSoon=D.recurring.some(r=>r.active!==false&&r.propertyId===p.id&&historicalLoanCategories.has(r.category)&&(!r.start||r.start<=date.slice(0,7))&&(!r.end||r.end>=date.slice(0,7)));
    const ambiguous=D.tx.some(t=>!t.loanId&&!t.pending&&t.propertyId===p.id&&t.type==='out'&&historicalLoanCategories.has(t.category)&&t.date.slice(0,7)===date.slice(0,7)&&!chosen.has(t.id));
    if(recSoon||match.length>1||match.length===1&&chosen.has(match[0].id)||!match.length&&ambiguous||isPeriodLocked(p.id,date)||match[0]&&isPeriodLocked(p.id,match[0].date)){skipped.push(x);continue}
    const legacy=match[0];if(legacy)chosen.add(legacy.id);
    const rec=paymentRecord(p,l,x,{id:`mt_${l.id}_${x.date}`,pending:true},{date:legacy?.date||date,amount:x.amount,interest:x.estInterest,verified:false,legacy});
    rec.closing=x.balance;records.push(rec);
   }
   ml('bulkinfo').innerHTML=ms('Onaylanacak|To confirm',records.length)+ms('Mevcut kayıtla eşleşen|Matched to existing',records.filter(t=>t.linkedLegacy).length)+ms('İnceleme gerekli · atlanan|Skipped for review',skipped.length)+(skipped.length?'<p class="small late">'+skipped.slice(0,8).map(x=>fmtDate(x.date)).join(', ')+'</p>':'');
   return records;
  };
  function draw(){try{preview()}catch(e){ml('bulkinfo').textContent=e.message}}
  root.querySelector('.fields2').oninput=draw;draw();mc('exit',closeModal);
  mc('bulkApply',async()=>{
   const records=preview();if(!records.length)return;
   // Recalculate balances from the combined ledger while preserving recorded interest values.
   const result=M.plan(l,[...paid(l),...records]);
   for(const t of records){const x=result.rows.find(x=>x.date===t.due);if(!x)throw Error('Missing payment calculation');t.interest=x.estInterest;t.principal=M.round(t.amount-t.interest);t.closing=x.balance;t.estimate=x.estInterest}
   if(!confirm(mt('Seçili taksitler gerçekten ödendi mi? Bu işlem tahmini faiz payını kaydeder.|Were all selected payments made? Estimated interest will be recorded.')))return;
   await DB.insertAll('tx',records,{replace:true});await loadAll();Sync.schedule();GoogleRem.schedule();closeModal();render();fillMissingRates().catch(console.warn);
  });
 });
}
function loanPay(t){
 const l=loanBy(t.loanId);if(!l)return;
 const p=propById(l.propertyId);if(t.loanAdjustment)return loanEvents(p,l);
 const z=plans.get(l.id),x=z.rows.find(r=>r.date===t.due),money=n=>fmtMoney(n,p.currency);
 if(!x)return;
 const legacy=t.pending?legacyPayments(p,l,x):[];
 const blocked=isPeriodLocked(p.id,t.date||x.scheduled||x.date);
 const prior=t.history||[],selectLegacy=legacy.length?field('link','Mevcut gider kaydı|Existing expense','',Object.fromEntries([['','Yeni kayıt (yalnız eşleşme yoksa)|New entry (only if no match)'],...legacy.map(a=>[a.id,fmtDate(a.date)+' · '+money(a.amount)+' · '+a.desc])])):'';
 openModal(`<h3>${esc(l.name)} · ${fmtDate(x.scheduled||x.date)}</h3>
 ${prior.length?'<details><summary>'+mt('Geçmiş|History')+'</summary>'+prior.map(h=>ms(esc(h.date),money(h.amount)+' · '+money(h.interest))).join('')+'</details>':''}
 ${ms('Planlanan|Planned',money(x.expected))+ms('Tahmini faiz payı|Estimated interest share',money(x.estInterest))+ms('Dönem içi biriken faiz|Unposted interest',money(x.accrued))}
 ${selectLegacy}<div class="fields2">${field('date','Ödeme tarihi|Payment date',t.pending?(x.scheduled||x.date):t.date,'date')+field('amt','Banka ödemesi|Bank payment',x.amount)+field('int','Faiz payı|Interest portion',x.interest)+field('fx','AUD kuru · isteğe bağlı|AUD rate · optional',t.rate||'')}</div>
 <label class="mlcheck"><input id="ml_verified" type="checkbox" ${t.interestVerified===true?'checked':''}> ${mt('Faiz payını banka ödeme planı / ekstresiyle doğruladım.|Interest amount verified against bank schedule / statement.')}</label>
 ${blocked?'<p class="late">'+mt('Bu dönem kilitli.|This period is locked.')+'</p>':''}
 <div id="ml_diff" class="mlpreview"></div><p class="small muted">${mt('Günlük kredilerde aylık faiz kesintisini Hareketler ekranında girin. Taksit içindeki faiz payı ayrı bir bilgidir.|For daily loans, enter monthly interest posted in Events. Interest allocation is separate.')}</p>
 <div class="row">${mb('exit','Vazgeç|Cancel')+mb('ok',t.pending?'Ödendi|Paid':'Güncelle|Update','primary')+(!t.pending?mb('undo','Onayı kaldır|Undo payment'):'')}</div>`,root=>{
  function draw(){ml('diff').innerHTML=ms('Anapara|Principal',money(mn('amt')-mn('int')))+ms('Taksit farkı|Payment difference',money(mn('amt')-x.expected))+ms('Faiz farkı|Interest difference',money(mn('int')-x.estInterest))}
  draw();$('.fields2',root).oninput=draw;mc('exit',()=>{closeModal();render()});
  if(ml('link'))ml('link').onchange=()=>{const a=legacy.find(x=>x.id===mv('link'));if(a){ml('date').value=a.date;ml('amt').value=a.amount;ml('fx').value=a.rate||'';draw()}};
  if(blocked){ml('ok').disabled=true;if(ml('undo'))ml('undo').disabled=true;return}
  if(!t.pending)mc('undo',async()=>{
   if(confirm(mt('Ödeme tekrar beklemeye alınsın mı?|Reopen payment?'))){
    if(t.linkedLegacy){const rec={...t,category:t.previousCategory||'Kredi',loanId:undefined,due:undefined,interest:undefined,principal:undefined,interestVerified:undefined,linkedLegacy:undefined};await save('tx',rec)}
    else await softDelete('tx',{...t});closeModal();render()
   }
  });
  mc('ok',async()=>{
   const amount=M.round(mn('amt')),interest=M.round(mn('int')),date=mv('date'),fx=mn('fx'),verified=ml('verified').checked,existing=ml('link')?legacy.find(a=>a.id===mv('link')):null;
   if(!M.valid(date)||date>todayISO()||date<l.start||x.i>0&&date<=(z.rows[x.i-1]?.actual?.date||z.rows[x.i-1]?.scheduled||l.start)||date>=(z.rows[x.i+1]?.actual?.date||z.rows[x.i+1]?.scheduled||'9999-12-31')||!(amount>0)||interest<0||interest>amount||fx<0||!mv('int'))throw Error(mt('Ödeme tarihi komşu taksitler arasında olmalı; tutarı kontrol edin.|Payment date must be between adjacent instalments; check amounts.'));
   if(legacy.length&&!existing)throw Error(mt('Mevcut gideri seçerek çift kaydı önleyin.|Select the existing expense to avoid duplication.'));
   const possible=D.tx.some(a=>!a.loanId&&!a.pending&&a.propertyId===p.id&&a.type==='out'&&historicalLoanCategories.has(a.category)&&a.date.slice(0,7)===date.slice(0,7));
   if(!existing&&possible&&!confirm(mt('Bu ay başka kredi gideri var. Yeni ödemenin ayrı olduğundan emin misiniz?|Another loan expense exists in this month. Is this a distinct payment?')))return;
   const other=paid(l).filter(r=>r.id!==t.id);
   if(other.some(r=>r.due===t.due||r.due<t.due&&r.date>date||r.due>t.due&&r.date<date))throw Error(mt('Taksit sırasını kontrol edin|Check payment order'));
   const rec=paymentRecord(p,l,x,t,{date,amount,interest,fx,verified,legacy:existing});
   rec.closing=M.plan(l,[...other,rec]).rows.find(y=>y.date===t.due).balance;
   const prev=await DB.get('tx',rec.id);
   if(prev&&!prev.deleted&&prev.updatedAt!==(existing||t).updatedAt)throw Error(mt('Kayıt değişti. Yenileyin.|Entry changed. Refresh.'));
   await save('tx',rec);closeModal();render();fillMissingRates().catch(console.warn);
  });
 });
}
const mlKinds={rate:'Faiz oranı (%)|Rate (%)',offset:'Offset bakiyesi|Offset balance',bank:'Yeni banka taksiti|New bank payment',charge:'Banka faiz kesintisi|Bank interest posted',extra:'Ek ödeme|Extra repayment',redraw:'Redraw',balance:'Banka bakiye kontrolü|Bank balance check',fee:'Borç hesabına eklenen ücret|Fee debited to loan'};
function loanEvents(p,l){
 const z=plans.get(l.id)||{rows:[],postings:[],checks:[]},money=n=>fmtMoney(n,p.currency);
 openModal(`<h3>${esc(l.name)} · ${mt('Hareketler|Events')}</h3><p class="small muted">${mt('Faiz, taksit ve offset ayrı tarihlerde değişebilir. Gerçek faiz kesintisi aynı dönemin tahminini değiştirir. Eski onaylı taksitlerin faiz payları otomatik değişmez.|Rates, payments and offset have independent effective dates. Actual charges replace the cycle estimate. Recorded interest portions remain unchanged.')}</p>
 <div class="fields2">${field('when','Geçerlilik tarihi|Effective date',todayISO(),'date')+field('kind','Hareket|Change','offset',mlKinds)+field('value','Yeni değer|New value')+field('account','Offset hesabı|Offset account','main','text')+field('cycle','Faiz dönemi (YYYY-AA)|Interest cycle (YYYY-MM)',todayISO().slice(0,7),'month')}</div>
 <div class="row">${mb('exit','Kapat|Close')+mb('addEvent','Ekle|Add','primary')}</div>
 <div class="mlscroll eventlist">${l.events.map((e,i)=>ms(esc(fmtDate(e.date))+' · '+mt(mlKinds[e.kind]||e.kind)+(e.kind==='offset'?' · '+esc(e.account||'main'):'')+(e.cycle?' · '+esc(e.cycle):''),`${e.kind==='rate'?esc(e.value+'%'):money(e.value)} ${mb('remove'+i,'×')}`)).join('')}</div>
 ${l.method==='daily'?`<details open class="formgroup"><summary>${mt('Faiz kesintisi kontrolü|Posted interest audit')}</summary><div class="history-list">${z.postings.filter(x=>x.date<=todayISO()).slice().reverse().map(x=>`<button class="history-row charge-row" data-charge="${esc(x.cycle)}"><div class="spread"><strong>${fmtDate(x.date)}</strong><span class="tag ${x.verified?'in':''}">${x.verified?mt('Banka|Bank'):mt('Tahmin|Estimate')}</span></div><div class="spread"><span>${mt('Hesaplanan|Estimated')} · ${money(x.estimate)}</span><strong>${money(x.amount)} ›</strong></div>${x.verified?'<small>'+mt('Fark|Difference')+' '+money(x.amount-x.estimate)+'</small>':''}</button>`).join('')}</div></details>`:''}
 ${z.checks?.length?`<details open class="formgroup"><summary>${mt('Banka bakiye karşılaştırması|Bank balance comparison')}</summary>${z.checks.map(c=>ms(fmtDate(c.date),money(c.actual)+' · Δ '+money(c.diff))).join('')}</details>`:''}
 ${z.error?'<p class="late">'+esc(z.error)+'</p>':''}`,root=>{
  function kindUI(){
   ml('account').parentElement.hidden=mv('kind')!=='offset';
   ml('cycle').parentElement.hidden=mv('kind')!=='charge';
  }
  $$('[data-charge]',root).forEach(b=>b.onclick=()=>loanChargeForm(p,l,z.postings.find(x=>x.cycle===b.dataset.charge)));
  ml('kind').onchange=kindUI;kindUI();ml('when').onchange=()=>{ml('cycle').value=mv('when').slice(0,7)};
  async function change(events,txChanges=[]){
   const a={...l,events,updatedAt:Date.now()};M.check(a);M.plan(a,paid(l));
   await financeCommit(a,txChanges);render();loanEvents(p,a);
  }
  mc('exit',closeModal);mc('addEvent',async()=>{
   const date=mv('when'),kind=mv('kind'),value=mn('value'),account=mv('account').trim()||'main',cycle=mv('cycle');
   if(!mv('value')||!M.valid(date)||kind==='charge'&&(l.method!=='daily'||!cycle)||['charge','extra','redraw','fee','balance'].includes(kind)&&date>todayISO())throw Error(mt('Tarihi, dönemi ve tutarı kontrol edin.|Check date, cycle and amount.'));
   if(isPeriodLocked(p.id,date))throw Error(mt('Bu tarih kilitli.|Date is locked.'));
   if(l.events.some(e=>e.kind===kind&&(kind==='charge'?(e.cycle||e.date.slice(0,7))===cycle:e.date===date&&(kind!=='offset'||(e.account||'main')===account))))throw Error(mt('Aynı hareket mevcut; önce silin veya başka tarih seçin.|Duplicate event; remove existing or choose another date.'));
   const e={id:uid(),date,kind,value,...(kind==='offset'?{account}:{}),...(kind==='charge'?{cycle}:{})},changes=[];
   if(kind==='extra'){
    const candidates=D.tx.filter(t=>!t.loanId&&!t.pending&&!t.sharedId&&t.propertyId===p.id&&historicalLoanCategories.has(t.category)&&t.date===date&&Math.abs(t.amount-value)<.01);
    if(candidates.length>1)throw Error(mt('Birden fazla eski gider var. Önce kayıtları kontrol edin.|Multiple existing expenses. Review them first.'));
    const prior=candidates[0];
    if(prior&&!confirm(mt('Mevcut gideri bu ek ödemeye bağlayalım mı?|Link existing expense to this extra payment?')))return;
    e.txId=prior?.id||'ma_'+e.id;changes.push({...prior,id:e.txId,loanId:l.id,loanAdjustment:true,loanEventId:e.id,due:date,date,amount:value,principal:value,interest:0,closing:0,interestVerified:true,propertyId:p.id,currency:p.currency,type:'out',category:'Kredi Anapara',previousCategory:prior?.category,desc:l.name+' · '+mt('Ek ödeme|Extra repayment'),pending:false,updatedAt:Date.now()})
   }
   if(!confirmHistory(l,date))return;
   return change([...l.events,e].sort((a,b)=>a.date.localeCompare(b.date)),changes);
  });
  l.events.forEach((e,i)=>mc('remove'+i,async()=>{
   if(isPeriodLocked(p.id,e.date)){throw Error(mt('Bu tarih kilitli.|Date is locked.'))}if(!confirmHistory(l,e.date)||!confirm(mt('Hareket silinsin mi?|Remove event?')))return;
   const t=e.txId&&D.tx.find(t=>t.id===e.txId);
   const txChanges=t?[t.previousCategory?{...t,loanId:undefined,loanAdjustment:undefined,loanEventId:undefined,category:t.previousCategory,updatedAt:Date.now()}:{...t,deleted:true,updatedAt:Date.now()}]:[];
   return change(l.events.filter((_,j)=>i!==j),txChanges);
  }));
 });
}
function confirmHistory(l,date){
 return !paid(l).some(t=>t.date>=date)||confirm(mt('Bu hareket geçmiş hesaplanan bakiyeleri değiştirir. Kaydedilmiş taksit tutarları ve faiz payları korunur. Devam edilsin mi?|This changes historical estimates. Recorded payment amounts and interest portions are preserved. Continue?'))
}

function loanSim(p,l){
 const base=plans.get(l.id),money=n=>fmtMoney(n,p.currency);
 openModal(`<h3>${mt('Plan karşılaştırması|Compare schedules')}</h3><p>${mt('Bugünden itibaren. Kayıtlar değişmez. Sonraki tarihli değişiklikler korunur.|From today. No changes saved. Later events still apply.')}</p>
 <div class="fields2">${field('off','Offset')+field('rt','Faiz %|Rate %')+field('payment','Taksit|Payment')+field('extraPay','Tek ek ödeme|One extra payment')}</div><div class="mlpreview" id="ml_result"></div><div class="row">${mb('noOffset','Offset olmadan karşılaştır|Compare without offset')+mb('exit','Kapat|Close')}</div>`,root=>{
  function calc(){
   try{
    const events=[...l.events];
    for(const [k,kind] of Object.entries({off:'offset',rt:'rate',payment:'bank',extraPay:'extra'}))if(mv(k))events.push({date:todayISO()<l.start?l.start:todayISO(),kind,value:mn(k)});
    const z=M.plan({...l,events},paid(l));
    ml('result').innerHTML=ms('Faiz · mevcut → yeni|Interest · current → new',money(base.interest)+' → '+money(z.interest))+ms('Taksit sayısı|Payments',base.rows.length+' → '+z.rows.length)+ms('Son bakiye|Residual',money(base.remaining)+' → '+money(z.remaining));
   }catch(e){ml('result').textContent=e.message}
  }
  $('.fields2',root).oninput=calc;calc();mc('exit',closeModal);mc('noOffset',()=>{const date=todayISO()<l.start?l.start:todayISO(),accounts=new Set(['main',...l.events.filter(e=>e.kind==='offset').map(e=>e.account||'main')]);const events=[...l.events.filter(e=>e.kind!=='offset'||e.date<date),...[...accounts].map(account=>({kind:'offset',date,account,value:0}))];const z=M.plan({...l,events},paid(l));ml('result').innerHTML=ms('Mevcut → offsetsiz toplam faiz|Current → no-offset interest',money(base.interest)+' → '+money(z.interest))+ms('Offset faiz avantajı|Offset interest advantage',money(z.interest-base.interest))+ms('Tahmini bitiş|Projected payoff',fmtDate(base.rows.at(-1)?.date)+' → '+fmtDate(z.rows.at(-1)?.date))+ms('Vade sonu borç · offsetsiz|Residual without offset',money(z.remaining))});
 });
}


function loanAnalytics(l,p,z){
 const money=n=>fmtMoney(n,p.currency),now=todayISO();
 const rows=z.rows.filter(x=>x.date<=now),last=rows.at(-1);
 const a=paid(l).filter(t=>KiraExport.inPeriod(t,S.period)),sum=k=>a.reduce((s,t)=>s+t[k],0);
 const samples=z.rows.filter((x,i,r)=>i%Math.ceil(r.length/80)===0||i===r.length-1);
 const max=Math.max(1,l.balance,...samples.map(x=>x.balance));
 const points=samples.map((x,i)=>`${(i+1)*300/samples.length},${75-70*x.balance/max}`).join(' ');
 const chart=`<svg role="img" aria-label="${mt('Tahmini borç|Projected debt')}" viewBox="0 0 300 80" style="width:100%;max-height:130px;color:var(--brand)"><polygon fill="currentColor" opacity=".10" points="0,75 0,${75-70*l.balance/max} ${points} 300,75"/><polyline stroke="currentColor" stroke-width="2" fill="none" points="0,${75-70*l.balance/max} ${points}"/></svg>`;
 const aRate=l.events.filter(e=>e.kind==='rate'&&e.date<=now).at(-1)?.value??l.rate;
 const offset=z.snapshot?.offset??l.offset;
 const balance=z.snapshot?.balance??last?.balance??l.balance;
 return `<details class="mlanalytics"><summary>${mt('Analiz ve ödeme dağılımı|Analysis & allocation')} · ${esc(periodLabel(S.period))}</summary>
 ${ms('Anapara|Principal',money(sum('principal')))+ms('Faiz|Interest',money(sum('interest')))+ms('Banka doğrulamalı faiz|Bank-verified interest',money(a.filter(t=>t.interestVerified===true).reduce((s,t)=>s+t.interest,0)))}
 <div class="mlratio"><div style="width:${sum('amount')?100*sum('principal')/sum('amount'):0}%"></div></div>
 <small>${mt('Yeşil anapara · mavi faiz|Green principal · blue interest')}</small>
 ${ms('Offset',money(offset))+ms('Tahmini faiz matrahı|Estimated interest base',money(Math.max(0,balance-offset)))}
 ${l.method==='daily'?ms('Yaklaşık günlük faiz|Approx. daily interest',money(Math.max(0,balance-offset)*aRate/36500)):''}
 ${ms('Tahmini toplam faiz|Projected lifetime interest',money(z.interest))}
 <h4>${mt('Borç eğrisi · plan|Balance projection')}</h4>${chart}
 <div class="spread small"><span>${fmtDate(l.start)}</span><span>${fmtDate(z.rows.at(-1)?.date||l.first)}</span></div>
 <small>${mt('Tahmin, onaysız taksitlerin vadesinde ödendiğini varsayar. Kalan borcu banka ile kontrol edin.|Forecast assumes unpaid instalments are paid on time. Verify balance with the bank.')}</small></details>`;
}

