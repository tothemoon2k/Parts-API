const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeLookupInput}=require('./lookup-input.cjs');
const {lookup}=require('./lookup-core.cjs');
const vin='A'.repeat(17);
test('normalizes VIN input and preserves existing plate normalization',()=>{
 assert.deepEqual(normalizeLookupInput({vin:' '+vin.toLowerCase()+' ',component:' Alternator '}),{vin,component:'alternator'});
 assert.deepEqual(normalizeLookupInput({plate:'test-123',state:' nc ',component:' Alternator '}),{plate:'TEST123',state:'NC',component:'alternator'});
 for(const input of [{vin:'I'.repeat(17),component:'alternator'},{vin,plate:'TEST',state:'NC',component:'alternator'},{vin,part_number:'123'}])assert.throws(()=>normalizeLookupInput(input));
});
test('VIN uses live retailer resolution and all18 store inventory reads',async()=>{
 const requests=[];const result=await lookup({vin,component:'alternator'},{fetchImpl:async url=>{
  const u=new URL(url);requests.push(u);let data;
  if(u.pathname.endsWith('search-by-vin-or-license-plate'))data=[{vin,vehicleName:'Example vehicle',acesVehicleAttributes:{year:2003,makeId:1,modelId:2,vehicleTypeId:5}}];
  else if(u.pathname.endsWith('product-shelves'))data={productShelfResults:{totalNumberOfRecords:1,skuRecords:[{itemId:'7',partNumber:'A7',productDetailsPageUrl:'/p/7',vehicleFitment:{vehicleFit:'FITS'}}]}};
  else data={pdpResults:{products:[{itemId:'7',marketingCopy:'Example alternator'}]}};
  return {ok:true,status:200,text:async()=>JSON.stringify(data)};
 },inventoryProvider:async({stores})=>({complete:true,rows:stores.map(s=>({sku:'7',storeNumber:s.id,status:'observed',quantity:1,price:10})),errors:[]})});
 assert.equal(requests[0].searchParams.get('vin'),vin);assert.equal(requests[0].searchParams.has('licensePlate'),false);
 assert.equal(result.dataComplete,true);assert.equal(result.inventory.length,18);assert.equal(result.vehicle.vin,vin);
});
test('a different returned VIN stops before catalog or inventory requests',async()=>{
 let calls=0;const result=await lookup({vin,component:'alternator'},{fetchImpl:async()=>{calls++;return {ok:true,status:200,text:async()=>JSON.stringify([{vin:'1'.repeat(17)}])}},inventoryProvider:()=>{throw Error('must not run')}});
 assert.equal(calls,1);assert.equal(result.dataComplete,undefined);assert.equal(result.errors[0].code,'VEHICLE_MISMATCH');
});
