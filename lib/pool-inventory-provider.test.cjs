const test=require('node:test'),assert=require('node:assert/strict');
const {createInventoryProvider}=require('./pool-inventory-provider.cjs');
const skus=['1','2'],stores=[{id:'121'},{id:'4889'}];
function worker(storeNumber){return {storeNumber,ready:true,api:{blocked:false,async request(){return {status:200,data:skus.map(sku=>({preferredStoreNumber:storeNumber,availabilityInfoVO:{skuId:sku,bopusQuantity:storeNumber==='121'?1:0},skuPricingAndAvailability:{skuAvailabilityInfo:{storeRetailPrice:'10',storeCorePrice:'0'}}}))};}}};}
const input=()=>({skus,stores,deadline:performance.now()+1000,signal:new AbortController().signal});
test('returns full matrix across isolated store sessions',async()=>{
  const r=await createInventoryProvider(stores.map(s=>worker(s.id)))(input());assert.equal(r.complete,true);assert.equal(r.rows.length,4);assert.equal(r.rows.filter(r=>r.quantity===0).length,2);
});
test('fails readiness before fetching a partial store pool',async()=>{
  const w=worker('121');w.api.request=()=>{throw Error('must not fetch');};const r=await createInventoryProvider([w])(input());assert.equal(r.complete,false);assert.equal(r.errors[0].code,'STORE_POOL_NOT_READY');
});
test('quarantines challenged worker and stops scheduling more requests',async()=>{
  const a=worker('121'),b=worker('4889');let called=0;
  a.api.request=async()=>{a.api.blocked=true;return {status:403};};b.api.request=async()=>{called++;return {status:200};};
  const r=await createInventoryProvider([a,b],{concurrency:1})(input());assert.equal(r.complete,false);assert.equal(a.ready,false);assert.equal(called,0);
});
test('refuses inventory responses that belong to another store',async()=>{
  const a=worker('121'),b=worker('4889');b.api.request=a.api.request;
  const r=await createInventoryProvider([a,b])(input());assert.equal(r.complete,false);assert.equal(r.rows.length,2);assert.equal(r.errors[0].code,'INVALID_INVENTORY_RESPONSE');
});

test('deadline quarantines pending browser fetches before they settle, preserving completed workers',async()=>{
  const a=worker('121'),b=worker('4889'),controller=new AbortController();let release;
  b.api.request=()=>new Promise(resolve=>{release=resolve;});
  const pending=createInventoryProvider([a,b])({...input(),signal:controller.signal});
  await new Promise(resolve=>setImmediate(resolve));
  controller.abort();
  assert.equal(a.ready,true);assert.equal(b.ready,false);
  release({error:'fetch timed out'});await pending;
});
test('aborting a finished lookup does not quarantine healthy sessions',async()=>{
  const workers=stores.map(s=>worker(s.id)),controller=new AbortController();
  const result=await createInventoryProvider(workers)({...input(),signal:controller.signal});
  assert.equal(result.complete,true);controller.abort();assert.ok(workers.every(w=>w.ready));
});
test('large catalogs are split into bounded batches with no overlapping requests within a store',async()=>{
 const many=Array.from({length:58},(_,i)=>String(i+1)),calls=[],active=new Set();
 const workers=stores.map(s=>({...worker(s.id),api:{blocked:false,async request(url){
  assert.ok(!active.has(s.id));active.add(s.id);const batch=url.split('/').at(-1).split(',');calls.push({store:s.id,size:batch.length});assert.ok(batch.length<=27);
  await new Promise(r=>setImmediate(r));active.delete(s.id);return {status:200,data:batch.map(sku=>({preferredStoreNumber:s.id,availabilityInfoVO:{skuId:sku,bopusQuantity:1},skuPricingAndAvailability:{skuAvailabilityInfo:{storeRetailPrice:'10'}}}))};
 }}}));
 const r=await createInventoryProvider(workers,{concurrency:2})({...input(),skus:many});assert.equal(r.complete,true);assert.equal(r.rows.length,116);
 for(const store of stores)assert.deepEqual(calls.filter(c=>c.store===store.id).map(c=>c.size),[27,27,4]);
 assert.ok(r.timing.stores.every(s=>s.status===200&&s.batches.length===3));
});
test('a rejected later batch remains incomplete and preserves already observed quantities',async()=>{
 const w=worker('121');let n=0;w.api.request=async()=>++n===1?{status:200,data:[{preferredStoreNumber:'121',availabilityInfoVO:{skuId:'1',bopusQuantity:1},skuPricingAndAvailability:{skuAvailabilityInfo:{storeRetailPrice:'10'}}}]}:{status:400};
 const r=await createInventoryProvider([w],{batchSize:1})({...input(),stores:[stores[0]]});assert.equal(r.complete,false);assert.equal(r.rows.length,1);assert.equal(r.errors[0].code,'INVENTORY_REQUEST_FAILED');
});
