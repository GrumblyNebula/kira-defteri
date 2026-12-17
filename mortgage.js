
'use strict';
const Mortgage=(()=>{
 const day=86400000, time=d=>Date.parse(d+'T00:00:00Z'), iso=t=>new Date(t).toISOString().slice(0,10);
 const valid=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(time(d))&&iso(time(d))===d;
 const shift=(d,n)=>iso(time(d)+n*day);
 function month(d,n,anchor=+d.slice(-2)){
  const [y,m]=d.split('-').map(Number);
  return iso(Date.UTC(y,m-1+n,Math.min(anchor,new Date(Date.UTC(y,m+n,0)).getUTCDate())));
 }
 const round=x=>Math.round((x+Number.EPSILON)*100)/100;
 const pmt=(b,r,n)=>r?b*r/-Math.expm1(-n*Math.log1p(r)):b/n;
 const step={monthly:1,quarterly:3,yearly:12}, days={weekly:7,fortnight:14};
 function due(l,i){
  if(step[l.freq])return month(l.first,i*step[l.freq],l.anchor||+l.first.slice(-2));
  if(l.freq==='twice'){
   const a=+l.first.slice(-2),b=l.other;
   return month(l.first,Math.floor((i+(a>b?1:0))/2),i%2?b:a);
  }
  return shift(l.first,i*(days[l.freq]||l.interval));
 }
 function check(l){
  if(!l||!valid(l.start)||!valid(l.first)||l.first<=l.start||!['weekly','fortnight','monthly','twice','quarterly','yearly','custom'].includes(l.freq)||
    !['daily','monthly'].includes(l.method)||!['compound','simple','free','manual'].includes(l.grace)||
    l.anchor!==undefined||!Number.isInteger(l.n)||l.n<1||l.n>4000||!Number.isInteger(l.skip)||l.skip<0||l.skip>600||
    ![l.balance,l.bank,l.rate,l.offset,l.extra,l.io,l.delay,l.repeat,l.interval,l.post,l.other,l.opening].every(v=>Number.isFinite(v)&&v>=0&&v<1e12)||
    ![l.delay,l.repeat,l.interval,l.io,l.post,l.other].every(Number.isInteger)||l.rate>100||!l.balance||l.interval<1||l.interval>365||l.io>=l.n||l.post<1||l.post>31||l.delay>365||l.repeat>365||(l.before!==undefined&&(!Number.isInteger(l.before)||l.before<0||l.before>365))||
    (l.freq==='twice'&&(l.other<1||l.other>28||+l.first.slice(-2)>28||l.other===+l.first.slice(-2)))||
    (l.method==='monthly'&&l.freq!=='monthly')||(l.method==='daily'&&l.skip)||
    (l.grace==='manual'&&!l.opening)||typeof l.name!=='string'||!l.name.trim()||
    !Array.isArray(l.events)||l.events.length>2000||l.events.some(e=>!valid(e.date)||e.date<l.start||!['rate','offset','extra','redraw','bank','charge'].includes(e.kind)||!Number.isFinite(e.value)||e.value<0||e.value>1e12||e.kind==='rate'&&e.value>100)
    ||time(due(l,l.n-1))-time(l.start)>110*366*day) throw Error('Kredi alanlarını, vade sayısını ve tarihleri kontrol edin / Check loan terms and dates');
 }
 function plan(l,paid=[]){
  check(l);
  let rate=l.rate,off=l.offset,bank=l.bank, bal=l.balance, accrued=0, billed=0, saved=0, interest=0, added=0, variance=0;
  const monthly=l.method==='monthly',r=rate/100;
  if(monthly)bal=l.grace==='manual'?l.opening:bal*(l.grace==='simple'?1+r*l.skip:l.grace==='compound'?(1+r)**l.skip:1);
  const initial=bal;
  const factor=monthly?1:(days[l.freq]||({monthly:365/12,twice:365/24,quarterly:365/4,yearly:365}[l.freq])||l.interval)/365;
  let regular=pmt(bal,r*factor,l.n-l.io);
  const suggested=round(regular), rows=[],events=[...l.events].sort((a,b)=>a.date.localeCompare(b.date)), paidMap=new Map(paid.map(t=>[t.due,t]));
  let cur=l.start,post=month(cur,0,l.post),j=0;
  if(post<=cur)post=month(cur,1,l.post);
  for(let i=0;i<l.n;i++){
   const date=due(l,i),actual=paidMap.get(date),end=actual?.date||date;
   if(bal<=0&&!actual&&!paid.some(t=>t.due>=date))break;
   const before=bal;
   while(true){
    const next=[end,events[j]?.date,monthly?null:post].filter(Boolean).sort()[0];
    if(!monthly&&next>cur){
     const frac=(time(next)-time(cur))/day*rate/36500;
     accrued+=Math.max(0,bal-off)*frac;saved+=Math.min(off,bal)*frac;
    }
    cur=next;
    let override=null;
    while(events[j]?.date===next){
     const e=events[j++];
     if(e.kind==='offset')off=e.value;
     if(e.kind==='rate'){rate=e.value;regular=pmt(bal,rate/100*factor,l.n-Math.max(i,l.io))}
     if(e.kind==='bank')bank=e.value;
     if(e.kind==='extra'){added+=Math.min(bal,e.value);bal=Math.max(0,bal-e.value)}
     if(e.kind==='redraw')bal+=e.value;
     if(e.kind==='charge')override=e.value;
    }
    if(!monthly&&(next===post||override!==null)){
     const est=round(accrued),charge=override??est;
     variance+=charge-est;interest+=charge;billed+=charge;bal+=charge;accrued=0;
     if(next===post)post=month(post,1,l.post);
    }
    if(next===end)break;
   }
   if(monthly){
    const charge=round(Math.max(0,bal-off)*rate/100);
    saved+=Math.min(off,bal)*rate/100;interest+=charge;billed+=charge;bal+=charge;
   }
   const expected=round(Math.min(bal,(bank||(i<l.io?billed:round(regular)))+l.extra));
   const amount=actual?.amount??expected;
   const estInterest=round(Math.min(amount,billed));
   const part=actual?.interest??estInterest;
   if(actual&&monthly){bal+=part-estInterest;interest+=part-estInterest;variance+=part-estInterest}
   billed=Math.max(0,round(billed-estInterest));
   bal=Math.max(0,round(bal-amount));
   rows.push({date,i,amount,expected,interest:part,estInterest,principal:round(amount-part),balance:bal,rate,off,saved:round(saved),accrued:round(accrued),charged:round(interest),variance:round(variance),added,actual,before});
  }
  return {rows,initial:round(initial),suggested,remaining:round(bal+accrued),saved:round(saved),interest:round(interest+accrued+initial-l.balance)};
 }
 function reminders(l,rows,today,end){
  const out=[];
  if(!l.notify||l.closed)return out;
  for(const t of rows){
   if(t.actual||!t.amount||t.date<l.track)continue;
   if(l.before>0){
    const early=shift(t.date,-l.before);
    if(early>=today&&early<=end)out.push({id:'loan:'+l.id+':'+t.date+':before',tarih:early,row:t});
   }
   let d=shift(t.date,l.delay);
   if(l.repeat&&d<today)d=shift(d,Math.ceil((time(today)-time(d))/day/l.repeat)*l.repeat);
   while(d>=today&&d<=end){
    out.push({id:`loan:${l.id}:${t.date}:${d}`,tarih:d,row:t});
    if(!l.repeat)break;
    d=shift(d,l.repeat);
   }
  }
  return out;
 }
 return {plan,check,valid,month,shift,round,reminders,due};
})();
if(typeof module!=='undefined')module.exports=Mortgage;

