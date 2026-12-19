
'use strict';
async function localCheckpoint(){
 if(await DB.get('meta','before0111'))return;
 const snapshot=await Sync.snapshot();
 if(snapshot.props.length||snapshot.tx.length)await DB.put('meta',{id:'before0111',snapshot,at:Date.now()});
}
function validateBackup(data){
 const bad=()=>{throw Error(L('Geçersiz yedek. İçerik, tarih veya tutar hatalı.','Invalid backup. Check structure, dates and amounts.'))};
 if(!data||data.app!=='kira-defteri'||!Array.isArray(data.props)||!Array.isArray(data.tx))bad();
 for(const s of ['props','recurring','loans','docs','tx','reminders']){
  const set=new Set(),list=data[s]===undefined?[]:data[s];if(!Array.isArray(list))bad();
  for(const x of list){
   if(!x||typeof x.id!=='string'||!/^[\w-]{1,128}$/.test(x.id)||set.has(x.id)||x.updatedAt!=null&&!Number.isFinite(x.updatedAt))bad();
   set.add(x.id);
   if(x.deleted)continue;
   if(s==='props'&&(typeof x.name!=='string'||!x.name.trim()||!['TRY','USD','AUD'].includes(x.currency)))bad();
   if(s==='loans'){Mortgage.check(x);if(!Mortgage.valid(x.track))bad()}
   if(['tx','reminders'].includes(s)&&!Mortgage.valid(x.date))bad();
   if(s==='recurring'&&([x.start,x.end].some(v=>v&&!Mortgage.valid(v+'-01'))||x.start&&x.end&&x.start>x.end))bad();
   if(['recurring','tx'].includes(s)&&(x.amount!==null&&(!Number.isFinite(x.amount)||x.amount<0)||!['in','out','foreign-tax'].includes(x.type)))bad();
   if(s==='tx'&&x.loanId&&(!Mortgage.valid(x.due)||![x.interest,x.principal,x.closing].every(Number.isFinite)||Math.abs(x.interest+x.principal-x.amount)>.005))bad();
   if(s==='docs'&&x.blob)bad();
  }
 }
}
function financeSummary(v){
 const values={},errors=[];
 for(const p of D.props){
  const g=values[p.currency]??={assets:0,debt:0,count:0};
  if(p.valuation){g.assets+=p.valuation;g.count++}
  for(const l of D.loans.filter(l=>l.propertyId===p.id&&!l.closed)){
   const a=paid(l).sort((x,y)=>x.due.localeCompare(y.due)),z=plans.get(l.id);
   g.debt+=z?.snapshot?.balance??a.at(-1)?.closing??l.balance;
   if(z?.error){errors.push(p.name+' · '+z.error);continue;}
   if(z.remaining>1)errors.push(`${p.name} · ${l.name} · ${mt('Plan sonunda borç kalıyor|Balance at maturity')} ${fmtMoney(z.remaining,p.currency)}`);
   if(D.recurring.some(r=>r.active!==false&&r.propertyId===p.id&&r.category?.startsWith('Kredi')&&(!r.end||r.end>=l.track.slice(0,7))))errors.push(`${p.name} · ${mt('Kredi tekrarı var, çift kaydı kontrol edin|Check duplicate loan recurrence')}`);
   if(z.checks?.some(c=>Math.abs(c.diff)>.02))errors.push(p.name+' · '+mt('Banka bakiyesi farklı|Bank balance differs'));if(a.some(t=>Math.abs(t.amount-t.expected)>.01))errors.push(`${p.name} · ${mt('Taksit farkı var|Payment differs from plan')}`);
  }
 }
 const rows=Object.entries(values).filter(([,g])=>g.count||g.debt);
 if(!rows.length)return;
 const box=document.createElement('section');box.className='card mlcard';
 box.innerHTML=`<h3>${mt('Gayrimenkul portföyü|Property portfolio')}</h3>`+rows.map(([c,g])=>ms('Değer|Value',fmtMoney(g.assets,c))+ms('Kayıtlı borç|Recorded debt',fmtMoney(g.debt,c))+ms('Net|Equity',g.count===D.props.filter(p=>p.currency===c).length?fmtMoney(g.assets-g.debt,c):mt('Değer eksik|Missing valuation'))).join('')+errors.map(x=>`<p class="small late">${esc(x)}</p>`).join('');
 v.append(box);
}
function financeForm(p){
 const r=D.recurring.find(r=>r.id==='lease_'+p.id);
 openModal(`<h3>${esc(p.name)}</h3><div class="fields2">
 ${field('taxShare','AU vergi raporu sahiplik payı (%)|AU tax report ownership (%)',p.taxShare??100)+field('cost','Alış bedeli|Purchase price',p.cost)+field('bought','Alış tarihi|Purchase date',p.bought,'date')+field('valuation','Piyasa değeri|Market value',p.valuation)+field('asof','Değerleme tarihi|Valuation date',p.asof||todayISO(),'date')}
 </div>${isRental(p)?`<h3>${mt('Kira sözleşmesi|Lease')}</h3><div class="fields2">${field('tenant','Kiracı|Tenant',p.tenant,'text')+field('rent','Aylık kira|Monthly rent',r?.amount)+field('from','Başlangıç|Start',p.from,'date')+field('to','Bitiş|End',p.to,'date')+field('day','Ödeme günü|Due day',r?.day||1)+field('deposit','Emanet · bakiye|Deposit held',p.deposit)}</div><p class="small">${mt('Kira girilirse aylık tekrarlayan gelir oluşturulur. Depozito gelire eklenmez.|Rent creates recurring income. Deposit is excluded from income.')}</p>`:''}
 ${p.cost&&p.valuation?ms('Değer değişimi|Capital change',fmtMoney(p.valuation-p.cost,p.currency)):''}
 ${r&&p.valuation?ms('Brüt getiri|Gross yield',(r.amount*1200/p.valuation).toFixed(2)+'%'):''}
 <div class="row">${mb('exit','Kapat|Close')+mb('ok','Kaydet|Save','primary')}</div>`,()=>{
  mc('exit',closeModal);mc('ok',async()=>{
   if(mn('taxShare')<0||mn('taxShare')>100||!mv('taxShare'))throw Error(mt('Sahiplik 0–100 olmalı|Ownership must be 0–100'));
   if(p.taxLocks?.length&&mn('taxShare')!==(p.taxShare??100))throw Error(mt('Sahiplik için önce vergi kilidini açın.|Unlock tax periods before changing ownership.'));
   const a={...p,taxShare:mn('taxShare'),cost:mn('cost'),valuation:mn('valuation'),asof:mv('asof'),bought:mv('bought')};
   if(a.valuation!==p.valuation)a.valuations=[...(p.valuations||[]),{date:a.asof,amount:a.valuation}];
   if(isRental(p)){
    Object.assign(a,{tenant:mv('tenant'),from:mv('from'),to:mv('to'),deposit:mn('deposit')});
    if(a.to&&a.to<a.from||mn('rent')&&(!a.from||mn('day')<1||mn('day')>31||!Number.isInteger(mn('day')))||[mn('rent'),a.deposit,a.cost,a.valuation].some(v=>v<0))throw Error(mt('Tarih ve tutarı kontrol edin|Check dates and amounts'));
    if(mn('rent')&&D.recurring.some(x=>x.propertyId===p.id&&x.active!==false&&x.category==='Kira'&&x.id!==r?.id))throw Error(mt('Aktif kira zaten var. Tekrarlayanlardan düzenleyin.|Rent exists. Edit in recurring entries.'));
    if(mn('rent')||r)await save('recurring',{...r,id:'lease_'+p.id,propertyId:p.id,type:'in',category:'Kira',desc:'Kira',day:mn('day'),start:a.from.slice(0,7),end:a.to.slice(0,7),amount:mn('rent'),active:mn('rent')>0});
   }
   await save('props',a);closeModal();render();
  });
 });
}


async function syncBaseline(data,compare=false){
 const c=PCloud.conf,key='baseline-'+c.uid+'-'+c.folderId;
 const hash=x=>strHash(JSON.stringify(x)),index={};
 const stores=['props','recurring','tx','loans','reminders'];
 for(const s of stores)for(const r of data[s]||[])index[s+'/'+r.id]=hash(r);
 if(!compare)return DB.put('meta',{id:key,index});
 const prev=await DB.get('meta',key);if(!prev)return;
 const conflicts=[];
 for(const s of stores)for(const r of await DB.all(s)){
  const k=s+'/'+r.id,h=hash(r);
  if(index[k]!==undefined&&index[k]!==h&&prev.index[k]!==h&&prev.index[k]!==index[k])conflicts.push({s,id:r.id,local:r,remote:data[s].find(x=>x.id===r.id)});
 }
 if(!conflicts.length)return;
 const id='conflicts-'+Date.now();
 await DB.put('meta',{id,conflicts});
 await DB.put('meta',{id:'conflictsLast',key:id});
 toast(mt('Eşitleme farkları kaydedildi. Ayarlar’dan indirin.|Sync differences saved. Download in Settings.'),7000);
}
async function exportLocalCopy(id){
 let data=await DB.get('meta',id);
 if(id==='conflictsLast'&&data)data=await DB.get('meta',data.key);
 if(!data)return toast(mt('Kayıt yok|No records'));
 return deliver(new Blob([JSON.stringify(data.snapshot||data,null,2)],{type:'application/json'}),id+'.json');
}


function periodRange(kind,year){return kind==='fy'?{start:(year-1)+'-07-01',end:year+'-06-30'}:{start:year+'-01-01',end:year+'-12-31'}}
function isPeriodLocked(propertyId,date){
 if(!date)return false;
 const p=D.props.find(p=>p.id===propertyId);
 return !!p?.taxLocks?.some(lock=>date>=lock.start&&date<=lock.end)
}
async function guardEntries(records,restore=false){
 for(const r of records){
  const old=await DB.get('tx',r.id);
  if((!restore||old)&&(isPeriodLocked(r.propertyId,r.date)||old&&isPeriodLocked(old.propertyId,old.date))){
   // Identical data from sync can safely be skipped by the merge.
   if(old&&JSON.stringify({...old,updatedAt:0})===JSON.stringify({...r,updatedAt:0}))continue;
   throw Error(mt('Vergi dönemi kilitli. Önce Vergi ekranından kilidi açın.|Tax period is locked. Unlock it in Tax first.'))
  }
 }
}
async function financeCommit(loan,records){
 await guardEntries(records);
 await new Promise((resolve,reject)=>{
  const tx=DB.db.transaction(['loans','tx'],'readwrite');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Transaction failed'));
  tx.objectStore('loans').put(loan);for(const r of records)tx.objectStore('tx').put(r);
 });
 await loadAll();Sync.schedule();GoogleRem.schedule()
}
function taxLockControls(properties,kind,year){
 const {start,end}=periodRange(kind,year),locked=properties.filter(p=>p.taxLocks?.some(x=>x.start===start&&x.end===end));
 return `<div class="row"><button id="taxLock" class="btn" ${properties.length&&end<todayISO()?'':'disabled'}>${mt('Dönemi kilitle|Lock period')}</button><button id="taxUnlock" class="btn" ${locked.length?'':'disabled'}>${mt('Kilidi aç|Unlock')}</button><span class="muted small">${locked.length}/${properties.length} ${mt('mülk kilitli|properties locked')}</span></div><p class="small muted">${mt('Kilit, seçilen mülklerin gerçekleşen kayıtları ve kurlarını korur. Yalnız bitmiş dönemler kilitlenebilir.|Lock protects recorded transactions and rates for selected homes; completed periods only.')}</p>`;
}
function bindTaxLock(properties,kind,year){
 const {start,end}=periodRange(kind,year);
 async function change(lock){
  if(!properties.length||lock&&end>=todayISO())return;
  if(!confirm(lock?mt('Seçilen evlerin dönem kayıtları düzenlemeye kapatılsın mı?|Lock selected properties for this period?'):mt('Seçilen dönem yeniden düzenlenebilir olacak. Devam?|Allow editing this period again?')))return;
  const records=properties.map(p=>({...p,taxLocks:[...(p.taxLocks||[]).filter(x=>x.start!==start||x.end!==end),...(lock?[{start,end}]:[])],updatedAt:Date.now()}));
  await DB.insertAll('props',records,{replace:true});await loadAll();Sync.schedule();render()
 }
 $('#taxLock').onclick=()=>change(true).catch(e=>toast(e.message,5000));$('#taxUnlock').onclick=()=>change(false).catch(e=>toast(e.message,5000));
}


