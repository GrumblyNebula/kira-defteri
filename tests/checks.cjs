const assert=require('node:assert/strict');
module.exports=async({p,demo,errors})=>{
 let checks=0;
 function check(x,msg){assert.ok(x,msg);checks++;console.log("ok",msg)}
 const click=s=>p.locator(s).first().click({timeout:3500});
 const to=async(view,id=null)=>{await p.evaluate(([v,i])=>{S.view=v; S.propOpen=S.propId=i;render();scrollTo(0,0)},[view,id]);await p.waitForTimeout(120)};
 const see=async sel=>p.locator(sel).first().waitFor({timeout:3500});
 await click('#wAdd');await see('#modal:not(.hidden)');await p.evaluate(()=>closeModal());
 check(true,'First start and property dialog');
 await p.evaluate(demo);
 check(await p.evaluate(()=>parseAmount('1.234,56')===1234.56&&parseAmount('1,234.56')===1234.56&&parseAmount('1,234,567')===1234567&&isNaN(parseAmount('1.2,3'))&&evalAmount('1,234.56+5,44')===1240),'Amount formats');
 check(await p.evaluate(()=>document.querySelectorAll('.cash-panel .plot-pair').length===12),'Calendar months');
 await click('.chart-title .help-q');check((await p.locator('#helpBox').innerText()).includes('nakit akışı'),'Chart help');await p.keyboard.press('Escape');
 await click('.plot-table-btn');check(await p.locator('ledger-plot tbody tr').count()===12,'Table rows');await click('.plot-table-btn');
 await p.locator('.plot-area').press('Home');await p.locator('.plot-area').press('ArrowRight');
 check((await p.locator('.plot-date').innerText()).includes('Şubat'),'Keyboard month');
 await click('.plot-go');check((await p.locator('#modalBody').innerText()).includes('Şubat 2026'),'Month drill-down');await p.evaluate(()=>closeModal());
 await p.evaluate(()=>setPeriod('fy',2026));await click('.plot-table-btn');
 check((await p.locator('.plot-scroll tbody tr').first().innerText()).includes('Temmuz 2025')&&(await p.locator('.plot-scroll tbody tr').last().innerText()).includes('Haziran 2026'),'AU financial year');
 await p.evaluate(()=>{setPeriod('cal',2021);S.ozFilter='p:p3';render()});
 await click('[data-drill=out]');check(!((await p.locator('#modalBody').innerText()).includes('Alış Ödemesi')),'Purchase excluded from operating expenses');
 await p.evaluate(()=>{closeModal();D.tx.push(...[1,2,3].map(i=>({id:'z'+i,date:'2021-02-02',type:'out',category:'Test',currency:'USD',propertyId:'p3',amount:.01,rate:1.5})));render()});
 await click('[data-drill=net]');check((await p.locator('#modalBody').innerText()).includes('-0,06'),'Round per transaction');
 await p.evaluate(()=>{closeModal();S.ozFilter='p:deleted';S.period={kind:'cal',year:2026};D.tx.push({id:'q',propertyId:'p1',type:'in',amount:990000,category:'Other',date:todayISO(propById('p1')),currency:'USD'});render()});
 check(await p.locator('.cash-warning').count()===1 && !(await p.locator('.rent-strip').innerText()).includes('990.000') && await p.evaluate(()=>S.ozFilter==='all'),'Missing FX, rental filter, stale property');
 await p.evaluate(async()=>{await loadAll();render()});
 await click('[data-oz="p:p3"]');check(await p.locator('.card.item[data-prop]').count()===1,'Filter to one home');
 await p.evaluate(()=>{S.ozFilter='all';store('ozFilter','all');setPeriod('cal',2027)});await click('[data-mode=proj]');
 check((await p.locator('[data-drill=in]').innerText()).includes('6.605,00'),'Projection includes pending transactions');
 await p.evaluate(()=>{S.ozMode='real';store('ozMode','real');setPeriod('cal',2026)});
 const race=await p.evaluate(async()=>{
   const t={id:'lag',propertyId:'p3',type:'in',currency:'AUD',date:'2025-04-01',amount:1,category:'Kira',updatedAt:1}, rate={d:t.date,USD:1.45,TRY:.046};
   await DB.put('tx',{...t,amount:99,updatedAt:3});await FX.stamp(t,rate);const row=await DB.get('tx',t.id);
   await DB.put('tx',{...t,deleted:true});const deleted=await FX.stamp(t,rate);
   await DB.put('tx',{...t,date:'2025-05-01'});const moved=await FX.stamp(t,rate);
   await DB.put('tx',t);const home=propById('p3');
   await DB.put('props',{...home,taxLocks:[{start:'2025-01-01',end:'2025-12-31'}]});
   const locked=await FX.stamp(t,rate);await DB.put('props',home);await DB.put('tx',{...t,deleted:true});
   return [row.amount,row.updatedAt,row.fx?.USD,deleted,moved,locked];
 });
 assert.deepEqual(race,[99,3,1.45,false,false,false]);check(true,'FX update preserves edits, deletion, date and lock');
 check(await p.evaluate(()=>FX.of({amount:10,currency:'TRY',rate:.08,rateManual:true,fx:{TRY:.05}},'AUD')===.8),'Manual FX');
 const books=await p.evaluate(()=>[houseBook(propById('p3'),S.period).wb.toBlob().size,summaryBook(S.period).wb.toBlob().size]);
 check(books.every(s=>s>1000),'XLSX property and portfolio generation');
 const result = await p.evaluate(async()=>{
    const period={kind:'cal',year:2021}, house=houseBook(propById('p3'),period).wb, summary=summaryBook(period).wb;
    const amounts=[summary.sheets[0].cells.get('7,5').v,summary.sheets.find(s=>s.name==='ALIŞ').cells.get('7,6').v,house.sheets.find(s=>s.name==='ALIŞ').cells.get('4,6').v];
    const formulas=house.sheets[5].cells.get('4,14').f;
    return {amounts,formulas, data: await Promise.all([house,summary].map(async w=>Array.from(new Uint8Array(await w.toBlob().arrayBuffer()))))};
 });
 assert.deepEqual(result.amounts,[0,175000,175000]);check(result.formulas.includes('ROUND'),'Purchases preserved separately in both XLSX files');
 assert.ok(result.data.every(b=>b[0]===80 && b[1]===75));
 await p.evaluate(async()=>{
   await DB.put('recurring',{id:'stepped',amount:100,propertyId:'p3',day:2,desc:'Stepped',category:'Aidat',type:'out',freq:'month',start:'2026-09',end:'2026-10',steps:[{from:'2026-10',amount:225}]});await loadAll();render()
 });
 check(await p.evaluate(()=>planRows(propById('p3'),S.period).filter(t=>t.desc==='Stepped').length===2),'Overdue plans included in forecasts');
 await p.locator('[data-skip]').last().click();await click('#cYes');
 await p.waitForFunction(()=>D.recurring.some(r=>r.id==='stepped'&&r.skips?.includes('2026-10')),null,{timeout:4000});
 check(await p.evaluate(()=>recurrenceAt(D.recurring.find(r=>r.id==='stepped'),'2026-09').r.amount===100),'Skipping a stepped payment preserves base amount');
 await click('[data-payall]');await click('#cYes');
 await p.waitForFunction(()=>D.tx.some(t=>t.recurringId==='stepped'),null,{timeout:4000});
 check(await p.evaluate(()=>D.tx.filter(t=>t.recurringId==='stepped'&&t.amount===100&&t.date==='2026-09-02').length===1),'Bulk payment saved once on due date');
 check(await p.evaluate(()=>{
   const h=propById('p1'),z=invCalc({...h,valuations:[{date:'2026-01-01',amount:150000}]},'AUD',{value:true,infl:false},null);
   return z.partial && z.payback===null && z.ratio===null
 }),'Unavailable market conversion blocks payback claims');
 await p.clock.setFixedTime(new Date('2026-12-28T01:00:00Z'));
 check(await p.evaluate(()=>{
    const tx=D.tx;
    const due=['p1','p3'].map(propertyId=>({id:'day'+propertyId,propertyId,amount:10,date:'2026-12-28',pending:true,type:'out',desc:'Timezone'}));
    D.tx=[...tx,...due];
    const items=dueItems().filter(x=>x.desc==='Timezone'), alerts=actionNotices().filter(x=>x.label==='Timezone');
    D.tx=tx;
    return items.length===1 && items[0].p.id==='p3' && alerts.length===1 && alerts[0].p.id==='p3'
 }),'New York and Adelaide local due dates');
 await p.clock.setFixedTime(new Date('2026-12-28T09:00:00Z'));
 check(await p.evaluate(()=>{
   const el=document.createElement('div');
   el.innerHTML=yearBarsHTML({rows:[8,-1.7,0,null].map((real,i)=>({real,y:2018+i}))},2018);
   const bars=[...el.querySelectorAll('svg > rect')];
   return bars.length===4 && bars.every(b=>Number(b.getAttribute('y'))>=0 && Number(b.getAttribute('y'))+Number(b.getAttribute('height'))<150) && bars.slice(2).every(b=>b.getAttribute('height')==='0')
 }),'Signed range, zero and missing annual returns');
 await to('kayit','p3');await click('#propAddEntry');await see('#fAmt');
 await p.fill('#fDesc','Fixture transaction');await p.fill('#fAmt','1,234.56');await p.fill('#fDate','2026-04-03');await click('#fSave');
 await p.waitForFunction(()=>D.tx.some(t=>t.desc==='Fixture transaction'&&t.amount===1234.56),null,{timeout:4500});check(true,'Saved transaction from UI');
 await to('amort','p3');await see('#invBody .plot-area');
 await click('#invBody .plot-table-btn');check(await p.locator('#invBody .plot-scroll tbody tr').count()>20,'Cumulative timeline');
 await click('#amMode [data-am=years]');await see('#invBody .plot-area');check(await p.locator('#invBody .plot-pair').count()>=5,'Annual bars');
 await p.evaluate(()=>store('amView','all'));
 await to('value','p3');await see('.val-data');await p.locator('.val-plot svg').press('Home');check(await p.locator('.val-plot svg').getAttribute('aria-valuenow')==='1','Value keyboard');
 await click('.val-data summary');await see('.val-data tbody tr');check(true,'Value table');
 await click('[data-vt=rent]');await see('#mkBox');check(true,'Rental value tab');
 const loan=await p.evaluate(async()=>{
   const l={id:'testloan',name:'Loan test',model:'annuity',propertyId:'p3',start:'2025-05-01',first:'2025-06-01',track:'2025-06-01',freq:'monthly',method:'monthly',grace:'free',balance:120000,rate:0,n:120,skip:0,bank:0,offset:0,extra:0,opening:0,io:0,interval:1,post:1,other:15,delay:0,repeat:0,events:[]};
   await DB.put('loans',l);await loadAll();const z=plans.get(l.id);return [z.error,z.rows.length,z.rows.at(-1)?.balance,z.rows[0]?.principal]
 });check(loan[1]===120&&loan[2]===0&&loan[3]===1000,'Fixed loan 120 instalments');
 check(await p.evaluate(()=>{
   const l={...D.loans[0],method:'daily',model:'variable',freq:'fortnight',n:260,rate:6,bank:700,events:[{kind:'rate',date:'2026-01-01',value:6.2}]};
   const a=Mortgage.plan(l,[],'2026-01-02'),b=Mortgage.plan({...l,offset:20000},[],'2026-01-02');
   return b.interest<a.interest && b.snapshot.rate===6.2 && b.rows.every(r=>Money.round(r.principal+r.interest)===r.amount)
 }),'Variable loan with offset and rate change');
 await to('mortgage','p3');await click('.mlanalytics summary');await see('.mlanalytics ledger-plot .plot-area');
 await click('.mlanalytics .plot-table-btn');check(await p.locator('.mlanalytics tbody tr').count()===121,'Loan chart opening and each payment');
 check(await p.evaluate(()=>{const l=D.loans[0];l.closed=true;return !loanAssumed(propById(l.propertyId)).length}),'No synthetic payments on closed loan');
 await p.evaluate(async()=>{await DB.put('loans',{...D.loans[0],deleted:true});await loadAll()});
 check(await p.evaluate(()=>{const now=todayISO(propById('p3'));D.tx.push({id:'dup',propertyId:'p3',date:now,type:'out',amount:1,pending:true,possibleDuplicate:true});return !dueItems().some(r=>r.t?.id==='dup')}),'Flagged duplicate excluded');
 check(await p.evaluate(async()=>{
   const backup={app:'kira-defteri',props:await DB.all('props'),tx:await DB.all('tx')};validateBackup(backup);
   try{validateBackup({...backup,tx:[{...backup.tx[0],date:'2025-02-30'}]})}catch{return true}return false
 }),'Backup validation accepts fixture and rejects invalid date');
 await p.evaluate(async()=>{await loadAll();S.view='ozet';S.propOpen=null;render()});
 for(const width of [320,390,768,1024,1440]){
   await p.setViewportSize({width,height:850});
   for(const [v,id] of [['ozet'],['kayit'],['kayit','p3'],['hatirlat'],['vergi'],['ayar'],['yatirim'],['amort','p3'],['value','p3'],['lease','p3'],['notlar','p3'],['tenants','p3'],['tekrar','p3']]){
     await to(v,id);const a=await p.evaluate(()=>[document.documentElement.scrollWidth,document.querySelector('#view').innerText.slice(0,30)]);
     assert.ok(a[0]<=width+1,'Overflow '+[width,v,id,a]);
     if(!a[1])throw Error(v+' empty');
   }
 }
 await to('ozet');
 await p.setViewportSize({width:390,height:844});
 const chart=await p.locator('.plot-area').boundingBox();
 await p.mouse.click(chart.x+chart.width*7.5/12,chart.y+60);
 check((await p.locator('.plot-date').innerText()).includes('Ağustos'),'Pointer selection in narrow layout');
 await p.evaluate(()=>Simple.set(true));await see('.sv-head');check(true,'Simple view');
 await p.evaluate(()=>{localStorage.setItem('mulk-defteri.lang','en');Appearance.set('glass-dark')});await p.reload();await see('ledger-plot');
 check((await p.locator('.chart-title').innerText()).includes('Monthly cash flow'),'English after reload');
 await to('amort','p3');await see('.sv-fold');check(true,'Simple payback');
 await p.evaluate(()=>{S.view='ozet';S.propOpen=null;render()});
 await click('.plot-table-btn');check((await p.locator('ledger-plot').innerText()).includes('December 2026'),'English chart table');
 assert.deepEqual(errors,[]);console.log(checks,'checks, 65 layout cases');
}