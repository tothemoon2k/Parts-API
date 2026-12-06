const test=require('node:test'),assert=require('node:assert/strict');
const {createStringInventoryProvider,normalize}=require('./string-inventory-provider.cjs');
const envelope=(store,items)=>({envelopeVersion:1,integration:{site:'autozone',action:'store-stock',version:'2.0.0'},data:items.map(sku=>({sku,store,storePrice:123.45,price:99,corePrice:10,pickupQuantity:1,pickupAvailable:true,shipToHomeQuantity:123})),failures:[],warnings:[]});
const input=()=>({skus:['1','2'],stores:Array.from({length:18},(_,i)=>({id:String(i+1)})),deadline:performance.now()+2000,signal:new AbortController().signal});
test('managed provider dispatches18concurrent reads and validates the complete matrix',async()=>{
 let active=0,peak=0;const captures=[];
 const provider=createStringInventoryProvider({apiKey:'private-key',capture:r=>captures.push(r),fetchImpl:async(url,options)=>{
  active++;peak=Math.max(peak,active);await new Promise(r=>setImmediate(r));active--;
  const job=JSON.parse(options.body);assert.equal(options.headers.Authorization,'Bearer private-key');
  return {ok:true,status:200,json:async()=>envelope(job.store,job.items)};
 }});
 const result=await provider(input());assert.equal(peak,18);assert.equal(result.complete,true);assert.equal(result.rows.length,36);
 assert.equal(result.rows[0].price,123.45);assert.equal(result.rows[0].observedAt,null);assert.equal(result.freshnessVerified,false);
 assert.equal(JSON.stringify(captures).includes('private-key'),false);
});
test('partial200, wrong stores, missing and duplicate SKUs cannot pass coverage',()=>{
 for(const modify of [d=>d.failures.push({input:'2'}),d=>d.warnings.push({message:'partial'}),d=>{d.data[0].store='9';},d=>d.data.pop(),d=>d.data.push(d.data[0])]){
  const d=envelope('1',['1','2']);modify(d);assert.throws(()=>normalize(d,{store:'1',items:['1','2'],receivedAt:'now'}));
 }
 const d=envelope('1',['1']);d.data[0].pickupQuantity=null;d.data[0].storePrice=null;
 const [r]=normalize(d,{store:'1',items:['1'],receivedAt:'now'});assert.equal(r.status,'unknown');assert.equal(r.quantity,null);assert.equal(r.price,null);
});
test('more than27SKUs are split without dropping the final chunk',async()=>{
 const jobs=[];const provider=createStringInventoryProvider({apiKey:'key',fetchImpl:async(_,options)=>{const j=JSON.parse(options.body);jobs.push(j);return {ok:true,status:200,json:async()=>envelope(j.store,j.items)};}});
 const r=await provider({...input(),skus:Array.from({length:28},(_,i)=>String(i+1)),stores:[{id:'121'}]});
 assert.equal(r.complete,true);assert.deepEqual(jobs.map(j=>j.items.length),[27,1]);assert.equal(r.rows.length,28);
});
test('access denial stops further requests and neither retries nor exposes error bodies',async()=>{
 let calls=0;const provider=createStringInventoryProvider({apiKey:'key',concurrency:1,fetchImpl:async()=>{calls++;return {ok:false,status:403,json:async()=>({error:'secret'})};}});
 const r=await provider(input());assert.equal(calls,1);assert.equal(r.complete,false);assert.equal(r.errors[0].code,'INVENTORY_PROVIDER_HTTP_403');assert.equal(JSON.stringify(r).includes('secret'),false);
});
test('expired or aborted lookup starts no paid inventory requests',async()=>{
 let calls=0;const provider=createStringInventoryProvider({apiKey:'key',fetchImpl:async()=>{calls++;throw Error('must not call');}});
 const r=await provider({...input(),deadline:performance.now()-1});assert.equal(r.complete,false);assert.equal(calls,0);
 const c=new AbortController();c.abort();await provider({...input(),signal:c.signal});assert.equal(calls,0);
});
