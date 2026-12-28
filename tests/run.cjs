const {chromium}=require('playwright'), fs=require('fs'),path=require('path'),http=require('http');
// Fresh browser context and local-only server. Do not use an existing profile.
const appRoot=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
 let url=req.url.split('?')[0];if(url==='/')url='/index.html';
 if(!/^\/[a-z0-9./_-]+$/i.test(url)||url.includes('..')||!fs.existsSync(appRoot+url)||!fs.statSync(appRoot+url).isFile()){res.writeHead(404);return res.end()}
 res.setHeader('content-type',({'svg':'image/svg+xml','js':'text/javascript','css':'text/css','png':'image/png','webmanifest':'application/manifest+json','html':'text/html'})[url.split('.').pop()]||'text/plain');res.end(fs.readFileSync(appRoot+url))
});
async function demo(){
 const y=2026;
 S.period={kind:'cal',year:y};
 const props=[['Bahçe Katı','TRY','TR'],['Park Evleri','USD','US'],['Sahil Apartmanı','TRY','TR'],['Göl Evi','AUD','AU'],['Evimiz','AUD','AU']].map(([name,currency,country],i)=>({id:'p'+i,name,currency,country,icon:'apartment',use:i===4?'own':'rental',order:i,acq:{price:175000,date:'2021-06-17'},valuations:[{id:'a',date:'2022-03-01',amount:210000},{id:'b',date:'2024-06-01',amount:282000},{id:'c',date:'2026-10-10',amount:325000}]}));
 const tx=[];function add(i,date,amount,type,category,pending=false){
 const p=props[i],fx={USD:1.5,TRY:.05,on:date,cur:p.currency,d:date};
 tx.push({id:'x'+tx.length,propertyId:p.id,type,date,currency:p.currency,amount,category,desc:category,pending,rate:fx[p.currency]||1,fx,updatedAt:1000})}
 for(let i=0;i<4;i++){
 add(i,'2021-06-17',175000,'out','Alış Ödemesi');
 for(let j=0;j<54;j++){
 const date=new Date(Date.UTC(2022,6+j,10)).toISOString().slice(0,10);
 if(j%8!==i)add(i,date,[18000,1750,22000,1980][i]*(.6+.01*j),'in','Kira');
 add(i,date.slice(0,8)+'17',Math.round((Math.sin(j*3.4)+1.2)*[3600,330,4300,370][i]+(j===49&&i===1?4500:0)),'out','Tamir/Bakım')}
 add(i,'2027-01-0'+(i+1),[18000,1750,22000,1980][i],'in','Kira',true)}
 await DB.insertRaw('props',props,true);await DB.insertRaw('tx',tx,true);await loadAll();store('invPrefs',{unit:'AUD',value:false,inflBy:{}});render();
}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;const b=await chromium.launch({channel:'chrome',headless:true});try{
const p=await b.newPage({viewport:{width:1440,height:960},timezoneId:'Australia/Adelaide',locale:'tr-TR',serviceWorkers:process.argv.includes('--offline')?'allow':'block'});
const errors=[];p.on('pageerror',e=>{console.log('ERROR',e.message,e.stack);errors.push(e.message)});
await p.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
await p.clock.setFixedTime(new Date('2026-12-28T09:00:00Z'));await p.goto(url);await p.waitForSelector('#wAdd',{timeout:5000});
await require(process.argv.includes('--offline')?'./offline.cjs':'./checks.cjs')({p,demo,errors});
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close())


