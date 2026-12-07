const test=require('node:test'),assert=require('node:assert/strict');
const {createServer}=require('../http.cjs');
const token='test-token-'.repeat(4),input={plate:'LHZ2641',state:'NC',component:'alternator'};
async function fixture(t,runtime){const server=createServer({runtime,token,log:()=>{}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;return (route,options={})=>fetch(base+route,{...options,headers:{authorization:'Bearer '+token,...options.headers}});}
const result={dataComplete:true,timing:{totalMs:10},errors:[]};
test('VIN requests reach runtime normalized; conflicting identifiers never do',async t=>{const seen=[];const request=await fixture(t,{status:()=>({ready:true}),lookup:async input=>{seen.push(input);return result;}});const vin='A'.repeat(17);assert.equal((await request('/v1/lookup',{method:'POST',body:JSON.stringify({vin:vin.toLowerCase(),component:' Alternator '})})).status,200);assert.deepEqual(seen,[{vin,component:'alternator'}]);assert.equal((await request('/v1/lookup',{method:'POST',body:JSON.stringify({...input,vin})})).status,400);assert.equal(seen.length,1);});
test('unauthorized and invalid requests never reach retailer',async t=>{let called=0;const request=await fixture(t,{status:()=>({ready:true}),lookup:async()=>{called++;return result;}});assert.equal((await request('/v1/lookup',{method:'POST',headers:{authorization:'wrong'},body:JSON.stringify(input)})).status,401);assert.equal((await request('/v1/lookup',{method:'POST',body:JSON.stringify({...input,plate:'bad/plate'})})).status,400);assert.equal(called,0);});
test('not-ready pool returns 503 before any lookup',async t=>{const request=await fixture(t,{status:()=>({ready:false}),lookup:()=>{throw Error('must not run');}});assert.equal((await request('/readyz')).status,503);assert.equal((await request('/v1/lookup',{method:'POST',body:JSON.stringify(input)})).status,503);});
test('identical lookups coalesce and a different lookup receives busy',async t=>{let release,started,calls=0;const entered=new Promise(r=>started=r),wait=new Promise(r=>release=r);const request=await fixture(t,{status:()=>({ready:true}),lookup:async()=>{calls++;started();await wait;return result;}});const a=request('/v1/lookup',{method:'POST',body:JSON.stringify(input)});await entered;const b=request('/v1/lookup',{method:'POST',body:JSON.stringify(input)});const c=await request('/v1/lookup',{method:'POST',body:JSON.stringify({...input,component:'battery'})});assert.equal(c.status,429);release();assert.equal((await a).status,200);assert.equal((await b).status,200);assert.equal(calls,1);});
test('incomplete data cannot become a successful response',async t=>{const request=await fixture(t,{status:()=>({ready:true}),lookup:async()=>({...result,dataComplete:false,errors:[{code:'DEADLINE_EXCEEDED'}]})});assert.equal((await request('/v1/lookup',{method:'POST',body:JSON.stringify(input)})).status,504);});

test('authenticated pool preparation resumes in background without a service restart',async t=>{let called=0;const request=await fixture(t,{browser:{},status:()=>({ready:false}),fillPool:async()=>{called++;}});assert.equal((await request('/v1/pool/prepare',{method:'POST',headers:{authorization:'wrong'}})).status,401);assert.equal(called,0);assert.equal((await request('/v1/pool/prepare',{method:'POST'})).status,202);assert.equal(called,1);});

test('customer endpoint returns the public contract and never exposes internal diagnostics',async t=>{
 const rich={...result,parts:[{sku:'s',partNumber:'P',name:'Starter',detailsComplete:true}],stores:[{storeNumber:'1',address:'Main St'}],storeCoverage:{expectedStoreIds:['1']},catalog:{complete:true,groups:[{id:'g'}],stores:[{storeNumber:'1',partGroupId:'g'}]},inventory:[{sku:'s',storeNumber:'1',status:'observed',quantity:2,price:12}],inventoryTiming:{secret:'private'}};
 const request=await fixture(t,{status:()=>({ready:true}),lookup:async()=>rich});
 const res=await request('/v1/parts/search',{method:'POST',body:JSON.stringify(input)});const body=await res.json();
 assert.equal(res.status,200);assert.equal(body.count,1);assert.equal(body.parts[0].store.address,'Main St');assert.equal(body.requestId,res.headers.get('x-request-id'));assert.equal(body.inventoryTiming,undefined);
});
test('customer auth and unsupported fields fail before retailer calls with request IDs',async t=>{
 let calls=0;const request=await fixture(t,{status:()=>({ready:true}),lookup:async()=>{calls++;return result;}});
 const invalid=await request('/v1/parts/search',{method:'POST',body:JSON.stringify({...input,quantity:3})});assert.equal(invalid.status,400);const error=await invalid.json();assert.equal(error.error.code,'INVALID_INPUT');assert.ok(error.requestId);
 const auth=await request('/v1/parts/search',{method:'POST',headers:{authorization:'wrong'},body:JSON.stringify(input)});assert.equal(auth.status,401);assert.equal((await auth.json()).error.code,'UNAUTHORIZED');assert.equal(calls,0);
});
test('customer unresolved searches use 422 while incomplete inventory remains non-success',async t=>{
 const request=await fixture(t,{status:()=>({ready:true}),lookup:async()=>({...result,dataComplete:false,errors:[{code:'COMPONENT_AMBIGUOUS'}]})});
 const res=await request('/v1/parts/search',{method:'POST',body:JSON.stringify(input)});assert.equal(res.status,422);assert.equal((await res.json()).dataComplete,false);
});
test('customer-only ingress does not expose readiness, legacy lookup or pool preparation even with worker token',async t=>{
 let called=0;const server=createServer({runtime:{status:()=>({ready:true}),lookup:async()=>{called++;return result;}},token,log:()=>{},customerOnly:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 for(const [route,method] of [['/readyz','GET'],['/healthz','GET'],['/v1/lookup','POST'],['/v1/pool/prepare','POST'],['/v1/parts/search?debug=1','POST']]){
  const res=await fetch('http://127.0.0.1:'+server.address().port+route,{method,headers:{authorization:'Bearer '+token}});assert.equal(res.status,404);
 }
 assert.equal(called,0);
});

test('OReilly quantity input routes only to the explicitly configured retailer',async t=>{
 let autozoneCalls=0,received;
 const runtime={status:()=>({ready:true}),lookup:()=>{autozoneCalls++;throw Error('wrong retailer');}};
 const oreilly={status:()=>({ready:true}),lookup:async input=>{received=input;return {retailer:'oreilly',input,vehicle:null,parts:[],details:[],stores:[{id:'1'}],catalogs:[{storeId:'1',parts:[],total:0,totalPages:0,pagesRead:0}],inventory:[],coverage:{dataComplete:true},dataComplete:true,fitmentComplete:false,timing:{totalMs:1},errors:[]};}};
 const server=createServer({runtime,retailers:{oreilly},token,log:()=>{}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const res=await fetch('http://127.0.0.1:'+server.address().port+'/v1/parts/search',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({...input,retailer:'oreilly',quantity:1})});
 assert.equal(res.status,200);assert.equal((await res.json()).coverage.retailer,'oreilly');assert.equal(received.quantity,1);assert.equal(autozoneCalls,0);
});
test('unconfigured OReilly returns unavailable without falling back to AutoZone',async t=>{
 const request=await fixture(t,{status:()=>({ready:true}),lookup:()=>{throw Error('wrong retailer');}});
 const res=await request('/v1/parts/search',{method:'POST',body:JSON.stringify({...input,retailer:'oreilly',quantity:17})});assert.equal(res.status,503);
});

test('OReilly customer response preserves verified multi-unit fulfillment without inventing stock counts',async t=>{
 const row={retailer:'oreilly',key:'ABC|ONE',sku:'11',partNumber:'ONE',lineCode:'ABC',storeId:'1',requestedQuantity:17,requestedQuantityUnit:'retailer_sale_unit',canFulfillNow:true,quantityVerified:true,quantity:null,quantitySource:null,fulfillmentSource:'retailer_cart_quantity_validation',price:10,currency:'USD',pickupAvailable:true};
 const part={key:'ABC|ONE',sku:'11',itemNumber:'ONE',lineCode:'ABC',name:'Test part'};
 const oreilly={status:()=>({ready:true}),lookup:async()=>({retailer:'oreilly',vehicle:null,parts:[part],details:[{...part,fitment:[],saleUnit:'Each'}],stores:[{id:'1'}],catalogs:[{storeId:'1',parts:[part],total:1,totalPages:1,pagesRead:1}],inventory:[row],dataComplete:true,fitmentComplete:false,timing:{totalMs:1},errors:[]})};
 const server=createServer({runtime:{status:()=>({ready:false})},retailers:{oreilly},token,log:()=>{}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const res=await fetch('http://127.0.0.1:'+server.address().port+'/v1/parts/search',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({...input,retailer:'oreilly',quantity:17})});const body=await res.json();assert.equal(res.status,200);assert.equal(body.count,1);assert.equal(body.parts[0].requestedQuantity,17);assert.equal(body.parts[0].quantity,null);assert.equal(body.parts[0].saleUnit,'Each');assert.equal(body.parts[0].fulfillmentSource,'retailer_cart_quantity_validation');
});
