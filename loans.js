
'use strict';
const Loans={refresh:loanRefresh,reminders:loanReminders,view:loanView,pay:loanPay};
const M=Mortgage,plans=new Map(),loanBy=id=>D.loans.find(l=>l.id===id),paid=l=>D.tx.filter(t=>t.loanId===l.id&&!t.pending);
function loanRefresh(){
 plans.clear();
 for(const l of D.loans){
  const p=propById(l.propertyId);if(!p)continue;
  const plan=M.plan(l,paid(l));plans.set(l.id,plan);
  if(l.closed)continue;
  for(const x of plan.rows)if(!x.actual&&x.date>=l.track&&x.amount>0)
   D.tx.push({id:`mt_${l.id}_${x.date}`,loanId:l.id,due:x.date,date:x.date,type:'out',propertyId:p.id,currency:p.currency,category:'Kredi',amount:x.amount,interest:x.interest,principal:x.principal,desc:`${l.name} · ${x.i+1}/${l.n}`,pending:true});
 }
}
function loanReminders(today,end){
 return D.loans.flatMap(l=>{
  const p=propById(l.propertyId);if(!p)return [];
  return M.reminders(l,plans.get(l.id).rows,today,end).map(({id,tarih,row})=>({id,tarih,metin:`${p.name} · ${l.name} · ${fmtMoney(row.amount,p.currency)} · ${L('Ödeme onaylanmadı. Vade','Payment unconfirmed. Due')} ${fmtDate(row.date)}`}));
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
  const z=plans.get(l.id),rows=z.rows,a=paid(l),sum=k=>money(a.reduce((s,t)=>s+t[k],0)),next=rows.find(x=>!x.actual&&x.date>=l.track&&x.amount),last=rows.filter(x=>x.actual).at(-1),pct=Math.round(100*a.length/l.n);
  return `<section class="card mlcard"><div class="mlhero"><div class="spread"><strong>${esc(l.name)}</strong><span>${l.closed?mt('Arşiv|Archived'):l.kind==='Fixed'?mt('Sabit|Fixed'):mt('Değişken|Variable')} · ${l.events.filter(e=>e.kind==='rate'&&e.date<=todayISO()).at(-1)?.value??l.rate}%</span></div>
   <small>${mt('Kayıtlı bakiye · plana göre|Recorded balance · projected')}</small><h2>${money(last?.actual.closing??l.balance)}</h2>
   <progress value="${pct}" max="100"></progress><div class="spread">${a.length} / ${l.n} ${mt('onaylandı|confirmed')}<span>${pct}%</span></div></div>
   ${!l.closed&&next?ms('Sıradaki açık taksit|Next open payment',`${fmtDate(next.date)} · ${money(next.amount)}`):''}
   ${ms('Ödenen faiz|Interest paid',sum('interest'))+ms('Ödenen anapara|Principal paid',sum('principal'))+ms('Toplam ödeme|Payments',sum('amount'))+ms('Son vade|Last due',fmtDate(rows.at(-1)?.date||l.first))+ms('Tahmini kalan borç · plan sonu|Projected residual',money(z.remaining))+ms('Offset tasarrufu · tahmin|Estimated offset savings',money(z.saved))}
   ${loanAnalytics(l,p,z)}
   <div class="row">${mb('plan'+l.id,'Ödeme planı|Schedule','primary')+mb('event'+l.id,'Faiz ve offset|Rates & offset')+mb('edit'+l.id,'Düzenle|Edit')+mb('sim'+l.id,'Simülasyon|Simulate')}</div></section>`;
 }).join('')+`<div class="card">${mb('add','+ Mortgage','primary')}<p class="small muted">${mt('Karma kredi için iki ayrı bölüm ekleyin. Ödenen tutarlar yalnızca onaylı kayıtları içerir.|Use two loans for split rates. Paid totals only include confirmed entries.')}</p></div>`;
 mc('back',()=>{S.view='kayit';render()});mc('add',()=>loanEdit(p));
 for(const l of loans){mc('plan'+l.id,()=>loanSchedule(p,l));mc('event'+l.id,()=>loanEvents(p,l));mc('edit'+l.id,()=>loanEdit(p,l));mc('sim'+l.id,()=>loanSim(p,l))}
}


function loanEdit(p,old){
 const au=p.currency==='AUD',start=todayISO(),money=n=>fmtMoney(n,p.currency);
 const l=old||{id:uid(),propertyId:p.id,name:'Mortgage',start,first:au?M.shift(start,14):M.month(start,1),method:au?'daily':'monthly',kind:au?'Variable':'Fixed',freq:au?'fortnight':'monthly',n:au?780:120,delay:3,repeat:0,post:1,interval:14,other:15,track:start,notify:true,events:[],skip:0,grace:'compound',io:0,extra:0,offset:0};
 const lock=old&&paid(l).length;
 const fields={
  name:['Banka / kredi|Bank / loan','text'],balance:['Açılış borcu|Opening debt'],kind:['Tür|Type',{Fixed:'Sabit|Fixed',Variable:'Değişken|Variable'}],
  method:['Faiz hesabı|Interest basis',{monthly:'Aylık oran|Monthly rate',daily:'Yıllık · günlük /365|Annual · daily /365'}],rate:['Faiz (%)|Rate (%)'],
  start:['Kredi başlangıcı|Loan start','date'],first:['İlk taksit|First payment','date'],
  freq:['Sıklık|Frequency',{monthly:'Aylık|Monthly',fortnight:'14 günde bir|Fortnightly',weekly:'Haftalık|Weekly',twice:'Ayda iki|Twice monthly',quarterly:'Üç aylık|Quarterly',yearly:'Yıllık|Yearly',custom:'Özel|Custom'}],
  n:['Ödemeli taksit sayısı|Payment count'],interval:['Ara (gün)|Interval (days)'],other:['İkinci gün (1–28)|Other day (1–28)'],post:['Faiz kesim günü|Posting day'],offset:['Offset'],
  skip:['Ek erteleme ayı|Extra grace months'],grace:['Erteleme faizi|Grace interest',{compound:'Bileşik|Compound',simple:'Basit|Simple',free:'Faizsiz|None',manual:'Özel bakiye|Custom balance'}],opening:['Erteleme sonrası borç|After grace balance'],
  io:['İlk kaç taksit sadece faiz?|Interest-only payments'],bank:['Banka taksiti · boş = otomatik|Bank payment · blank = auto'],extra:['Her taksite ek|Extra per payment'],track:['Gider takibi başlangıcı|Track expenses from','date'],
  before:['Önceden (gün) · 0 kapalı|Days before · 0 off'],delay:['Vade sonrası gün|Days after due'],repeat:['Tekrar (gün) · 0 kapalı|Repeat days · 0 off']
 };
 openModal(`<h3>Mortgage · ${esc(p.name)} · ${esc(p.currency)}</h3><div class="mlform"><div class="fields2">${Object.entries(fields).map(([k,[label,t]])=>field(k,label,l[k],t)).join('')}</div>
 <p class="small">${mt('İlk taksit 12 ay sonraysa 11 ek ay + 1 normal dönem. Aylık oran için aylık ödeme seçin. Günlük öneri yaklaşıktır. Banka tutarı girilirse planda o kullanılır.|First payment after 12 months means 11 extra months and one regular cycle. Monthly rate requires monthly payments. Daily estimate is indicative. Bank amount overrides the estimate.')}</p>
 <label><input id="ml_notify" type="checkbox" ${l.notify?'checked':''}> ${mt('Ödenmediyse hatırlat|Remind if unpaid')}</label>
 <label><input id="ml_closed" type="checkbox" ${l.closed?'checked':''}> ${mt('Arşivle ve planı durdur|Archive and stop schedule')}</label>
 <div id="ml_preview" class="mlpreview"></div><div class="row">${mb('cancel','Vazgeç|Cancel')+mb('save','Kaydet|Save','primary')}</div></div>`,root=>{
  if(lock)for(const k in fields)if(!['name','track','before','delay','repeat'].includes(k))ml(k).disabled=true;
  const read=()=>{
   const a={...l,closed:ml('closed').checked,notify:ml('notify').checked};
   for(const k in fields)a[k]=fields[k][1]?mv(k):mn(k);
   if(a.method==='daily'){a.skip=0;a.grace='free'}
   if(!M.valid(a.track)||!mv('rate'))throw Error(mt('Tarih ve faiz girin|Enter dates and rate'));
   return a;
  };
  function preview(e){
   const monthly=mv('method')==='monthly';
   if(monthly&&e?.target===ml('method'))ml('freq').value='monthly';
   if(!lock&&[ml('start'),ml('first')].includes(e?.target)){
    const a=new Date(mv('start')),b=new Date(mv('first'));ml('skip').value=Math.max(0,12*(b.getUTCFullYear()-a.getUTCFullYear())+b.getUTCMonth()-a.getUTCMonth()-1);
   }
   for(const [k,show] of Object.entries({skip:monthly,grace:monthly,post:!monthly,interval:mv('freq')==='custom',other:mv('freq')==='twice',opening:monthly&&mv('grace')==='manual'}))ml(k).parentElement.style.display=show?'':'none';
   try{
    const a=read(),z=M.plan(a,paid(l));
    ml('preview').innerHTML=ms('Hesaplanan taksit|Calculated payment',money(z.suggested))+(a.bank?ms('Banka − hesap|Bank − estimate',money(a.bank-z.suggested)):'')+ms('Son vade|Last due',fmtDate(M.due(a,a.n-1)))+ms('Plan sonu bakiye|Residual',money(z.remaining));
   }catch(err){ml('preview').textContent=err.message}
  }
  $('.mlform',root).oninput=preview;preview();mc('cancel',closeModal);
  mc('save',async()=>{
   const a=read();M.check(a);
   if(!old&&D.recurring.some(r=>r.propertyId===p.id&&r.active!==false&&r.category==='Kredi'&&(!r.end||r.end>=a.track.slice(0,7))))throw Error(mt('Çift gideri önlemek için eski kredi tekrarına bitiş ayı girin.|Set an end month on the existing repayment first.'));
   await save('loans',a);closeModal();render();
  });
 });
}
function loanSchedule(p,l){
 const z=plans.get(l.id),money=n=>fmtMoney(n,p.currency),rows=z.rows;
 openModal(`<div class="spread"><h3>${esc(l.name)}</h3>${mb('exit','Kapat|Close')}</div>
 <div class="row">${mb('excel','Excel')}${field('filter','Görünüm|View','all',{all:'Tümü|All',interest:'Faiz|Interest',principal:'Anapara|Principal',amount:'Taksit|Payment'})}</div>
 <div class="mlscroll"><table id="ml_table"><thead><tr>${['Vade|Due','Taksit|Payment','Faiz|Interest','Anapara|Principal','Bakiye|Balance'].map(x=>`<th>${mt(x)}</th>`).join('')}</tr></thead><tbody></tbody></table></div><p class="small">${mt('✓ Onaylı · Diğer satırlar tahmin. Ödemeyi kaydetmek için vadesi gelen satıra dokunun.|✓ Confirmed · Other rows are estimates. Tap a due payment to record it.')}</p>`,root=>{
  function draw(){
   const f=mv('filter'),keys=['amount','interest','principal','balance'];
   $$('th',root).forEach((h,i)=>h.hidden=i>0&&i<4&&f!=='all'&&keys[i-1]!==f);
   $('tbody',root).innerHTML=rows.map(x=>`<tr><td><button class="btn" data-payloan="${x.i}" ${x.date>todayISO()||!x.amount?'disabled':''}>${x.actual?'✓ ':''}${fmtDate(x.date)}</button></td>${keys.filter(k=>f==='all'||k===f||k==='balance').map(k=>`<td>${money(x[k])}</td>`).join('')}</tr>`).join('');
   $$('[data-payloan]',root).forEach(b=>b.onclick=()=>{const x=rows[+b.dataset.payloan];loanPay(x.actual||{loanId:l.id,due:x.date,id:`mt_${l.id}_${x.date}`,pending:true})});
  }
  draw();ml('filter').onchange=draw;const active=rows.find(r=>!r.actual&&r.date>=l.track);if(active){const target=$('[data-payloan="'+active.i+'"]',root);if(target)target.closest('.mlscroll').scrollTop=Math.max(0,target.offsetTop-120)}mc('exit',closeModal);
  mc('excel',()=>{
   const w=new MiniXLSX.Workbook(),s=w.addSheet('Mortgage');
   [['Due','Payment','Interest','Principal','Balance','Confirmed','Paid date','Expected','Rate %','Offset'],...rows.map(x=>[x.date,x.amount,x.interest,x.principal,x.balance,x.actual?'Yes':'No',x.actual?.date||'',x.expected,x.rate,x.off])].forEach((r,i)=>r.forEach((v,j)=>s.set(MiniXLSX.col(j+1)+(i+1),v,i?typeof v==='number'?MiniXLSX.S.moneyIn:MiniXLSX.S.text:MiniXLSX.S.header)));
   return deliver(w.toBlob(),'Mortgage.xlsx');
  });
 });
}


function loanPay(t){
 const l=loanBy(t.loanId);if(!l)return;
 const p=propById(l.propertyId),x=plans.get(l.id).rows.find(r=>r.date===t.due),money=n=>fmtMoney(n,p.currency);
 if(!x)return;
 openModal(`<h3>${esc(l.name)} · ${fmtDate(t.due)}</h3>
 ${!t.pending&&t.history?.length?'<details><summary>'+mt('Geçmiş|History')+'</summary>'+t.history.map(h=>ms(esc(h.date),money(h.amount)+' · '+money(h.interest))).join('')+'</details>':''}
 ${ms('Planlanan|Planned',money(x.expected))+ms('Tahmini faiz payı|Estimated interest share',money(x.estInterest))+ms('Dönem içi biriken faiz|Unposted interest',money(x.accrued))}
 <div class="fields2">${field('date','Ödeme tarihi|Payment date',t.pending?(t.due>todayISO()?todayISO():t.due):t.date,'date')+field('amt','Banka ödemesi|Bank payment',x.amount)+field('int','Faiz payı|Interest portion',x.interest)+field('fx','AUD kuru · isteğe bağlı|AUD rate · optional',t.rate||'')}</div>
 <div id="ml_diff" class="mlpreview"></div>
 <p class="small">${mt('Günlük kredilerde bankanın aylık faiz kesintisini Faiz ve offset ekranında girin. Buradaki faiz payı ödeme dağılımıdır.|For daily loans enter monthly bank charges under Rates & offset. This amount allocates the payment.')}</p>
 <div class="row">${mb('exit','Vazgeç|Cancel')+mb('ok',t.pending?'Ödendi|Paid':'Güncelle|Update','primary')+(!t.pending?mb('undo','Onayı kaldır|Undo payment'):'')}</div>`,root=>{
  function draw(){ml('diff').innerHTML=ms('Anapara|Principal',money(mn('amt')-mn('int')))+ms('Taksit farkı|Payment difference',money(mn('amt')-x.expected))+ms('Faiz farkı|Interest difference',money(mn('int')-x.estInterest))}
  draw();$('.fields2',root).oninput=draw;mc('exit',()=>{closeModal();render()});
  if(!t.pending)mc('undo',async()=>{if(confirm(mt('Ödeme tekrar beklemeye alınsın mı?|Reopen payment?'))){await softDelete('tx',{...t});closeModal();render()}});
  mc('ok',async()=>{
   const amount=M.round(mn('amt')),interest=M.round(mn('int')),date=mv('date'),fx=mn('fx');
   if(!M.valid(date)||date>todayISO()||date<l.start||date<=(plans.get(l.id).rows[x.i-1]?.date||l.start)||date>=(plans.get(l.id).rows[x.i+1]?.date||'9999-12-31')||!(amount>0)||interest<0||interest>amount||fx<0||!mv('int'))throw Error(mt('Tarih ve tutarı kontrol edin|Check payment details'));
   const other=paid(l).filter(r=>r.id!==t.id);
   if(other.some(r=>r.due===t.due||r.due<t.due&&r.date>date||r.due>t.due&&r.date<date))throw Error(mt('Taksit sırasını kontrol edin|Check payment order'));
   const rec={...t,propertyId:p.id,currency:p.currency,type:'out',category:'Kredi',desc:`${l.name} · ${x.i+1}/${l.n}`,date,amount,interest,principal:M.round(amount-interest),expected:x.expected,estimate:x.estInterest,pending:false,confirmedBy:who(),rate:fx||null,rateManual:!!fx,rateDate:fx?date:'',rateSource:fx?'Elle':''};
   rec.closing=M.plan(l,[...other,rec]).rows.find(y=>y.date===t.due).balance;
   if(!t.pending)rec.history=[...(t.history||[]),{date:t.date,amount:t.amount,interest:t.interest,at:t.updatedAt}];
   const prev=await DB.get('tx',rec.id);
   if(prev&&!prev.deleted&&prev.updatedAt!==t.updatedAt)throw Error(mt('Kayıt değişti. Yenileyin.|Entry changed. Refresh.'));
   await save('tx',rec);closeModal();render();fillMissingRates().catch(console.warn);
  });
 });
}
const mlKinds={rate:'Faiz oranı (%)|Rate (%)',offset:'Offset',bank:'Yeni taksit|New payment',charge:'Banka faiz kesintisi|Bank interest posted',extra:'Ek ödeme|Extra repayment',redraw:'Redraw'};
function loanEvents(p,l){
 const cutoff=paid(l).map(t=>t.date).sort().at(-1);
 openModal(`<h3>${esc(l.name)}</h3><p class="small">${mt('Offset için toplam bakiyeyi girin. Banka faiz kesintisi günlük hesabı o gün kapatır. Ek ödeme ve redraw yalnızca borç planını değiştirir.|Use total offset balance. Posting closes the daily cycle on that date. Extra payments and redraw adjust only the schedule.')}</p>
 ${field('when','Geçerlilik|Effective',todayISO(),'date')+field('kind','Hareket|Change','offset',mlKinds)+field('value','Yeni değer|New value')}
 <div class="row">${mb('exit','Kapat|Close')+mb('addEvent','Ekle|Add','primary')}</div>
 ${l.events.map((e,i)=>ms(fmtDate(e.date)+' · '+mt(mlKinds[e.kind]),`${e.value} ${e.date>cutoff||!cutoff?mb('remove'+i,'×'):''}`)).join('')}
 ${ms('Kesilen − tahmin|Posted − estimate',fmtMoney(plans.get(l.id).rows.at(-1)?.variance||0,p.currency))}`,()=>{
  async function update(events){const a={...l,events};M.check(a);await save('loans',a);render();loanEvents(p,a)}
  mc('exit',closeModal);mc('addEvent',()=>{
   const date=mv('when'),kind=mv('kind'),value=mn('value');
   if(!mv('value')||date<=cutoff||l.events.some(e=>e.date===date&&e.kind===kind)||kind==='charge'&&l.method!=='daily')throw Error(mt('Tarih onaylı, hareket yineleniyor veya tür uygun değil.|Locked date, duplicate or invalid event.'));
   return update([...l.events,{date,kind,value}].sort((a,b)=>a.date.localeCompare(b.date)));
  });
  l.events.forEach((e,i)=>{if(ml('remove'+i))mc('remove'+i,()=>update(l.events.filter((_,j)=>i!==j)))});
 });
}
function loanSim(p,l){
 const base=plans.get(l.id),money=n=>fmtMoney(n,p.currency);
 openModal(`<h3>${mt('Plan karşılaştırması|Compare schedules')}</h3><p>${mt('Bugünden itibaren. Kayıtlar değişmez. Sonraki tarihli değişiklikler korunur.|From today. No changes saved. Later events still apply.')}</p>
 <div class="fields2">${field('off','Offset')+field('rt','Faiz %|Rate %')+field('payment','Taksit|Payment')+field('extraPay','Tek ek ödeme|One extra payment')}</div><div class="mlpreview" id="ml_result"></div>${mb('exit','Kapat|Close')}`,root=>{
  function calc(){
   try{
    const events=[...l.events];
    for(const [k,kind] of Object.entries({off:'offset',rt:'rate',payment:'bank',extraPay:'extra'}))if(mv(k))events.push({date:todayISO()<l.start?l.start:todayISO(),kind,value:mn(k)});
    const z=M.plan({...l,events},paid(l));
    ml('result').innerHTML=ms('Faiz · mevcut → yeni|Interest · current → new',money(base.interest)+' → '+money(z.interest))+ms('Taksit sayısı|Payments',base.rows.length+' → '+z.rows.length)+ms('Son bakiye|Residual',money(base.remaining)+' → '+money(z.remaining));
   }catch(e){ml('result').textContent=e.message}
  }
  $('.fields2',root).oninput=calc;calc();mc('exit',closeModal);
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
 const offset=l.events.filter(e=>e.kind==='offset'&&e.date<=now).at(-1)?.value??l.offset;
 const balance=last?.balance??l.balance;
 return `<details class="mlanalytics"><summary>${mt('Analiz ve ödeme dağılımı|Analysis & allocation')} · ${esc(periodLabel(S.period))}</summary>
 ${ms('Anapara|Principal',money(sum('principal')))+ms('Faiz|Interest',money(sum('interest')))}
 <div class="mlratio"><div style="width:${sum('amount')?100*sum('principal')/sum('amount'):0}%"></div></div>
 <small>${mt('Yeşil anapara · mavi faiz|Green principal · blue interest')}</small>
 ${ms('Offset',money(offset))+ms('Tahmini faiz matrahı|Estimated interest base',money(Math.max(0,balance-offset)))}
 ${l.method==='daily'?ms('Yaklaşık günlük faiz|Approx. daily interest',money(Math.max(0,balance-offset)*aRate/36500)):''}
 ${ms('Tahmini toplam faiz|Projected lifetime interest',money(z.interest))}
 <h4>${mt('Borç eğrisi · plan|Balance projection')}</h4>${chart}
 <div class="spread small"><span>${fmtDate(l.start)}</span><span>${fmtDate(z.rows.at(-1)?.date||l.first)}</span></div>
 <small>${mt('Tahmin, onaysız taksitlerin vadesinde ödendiğini varsayar. Kalan borcu banka ile kontrol edin.|Forecast assumes unpaid instalments are paid on time. Verify balance with the bank.')}</small></details>`;
}

