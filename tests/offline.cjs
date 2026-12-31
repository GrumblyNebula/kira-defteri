const assert=require('node:assert/strict');
module.exports=async ({p,demo,errors})=>{
 await p.evaluate(demo);
 await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:15000});
 const state=await p.evaluate(async()=>{const key=(await caches.keys())[0];const cache=await caches.open(key);return [key,(await cache.keys()).length]});
 console.log('CACHE',state);assert.equal(state[0],'kira-defteri-v'+(await p.evaluate(()=>APP_VERSION)));
 await p.context().setOffline(true);await p.reload({waitUntil:'domcontentloaded'});
 await p.waitForSelector('ledger-plot .plot-area',{timeout:7000});
 const a=await p.evaluate(()=>[D.props.length,D.tx.length,document.querySelector('.brand img').naturalWidth]);console.log('OFFLINE',a);assert.ok(a[0]===5&&a[1]>200&&a[2]>0);assert.deepEqual(errors,[])
}