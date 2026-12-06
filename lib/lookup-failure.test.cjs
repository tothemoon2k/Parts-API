const test=require('node:test'),assert=require('node:assert/strict');
const {lookup}=require('./lookup-core.cjs');
const json=(data,status=200)=>({status,ok:status===200,text:async()=>JSON.stringify(data)});
const plate=[{vehicleName:'test',acesVehicleAttributes:{year:2010,makeId:1,modelId:1,vehicleTypeId:1}}];
test('catalog timeouts retain their deadline classification and never launch inventory',async()=>{
 let inventoryCalls=0;
 const result=await lookup({plate:'TEST',state:'NC',component:'alternator'},{concurrency:18,inventoryProvider:async()=>{inventoryCalls++;},fetchImpl:async url=>{
  if(url.includes('search-by-vin-or-license-plate'))return json(plate);
  throw Object.assign(Error('Timed out'),{name:'TimeoutError'});
 }});
 assert.equal(result.errors[0].code,'DEADLINE_EXCEEDED');assert.equal(inventoryCalls,0);assert.equal(result.catalog.complete,false);
 assert.ok(result.catalog.stores.every(s=>s.code==='DEADLINE_EXCEEDED'));assert.deepEqual(result.inventory,[]);
});
test('catalog retailer denial remains a block instead of a generic coverage error',async()=>{
 const result=await lookup({plate:'TEST',state:'NC',component:'alternator'},{concurrency:18,fetchImpl:async url=>url.includes('search-by-vin-or-license-plate')?json(plate):json({},403)});
 assert.equal(result.errors[0].code,'UPSTREAM_BLOCKED');assert.equal(result.catalog.complete,false);
});
