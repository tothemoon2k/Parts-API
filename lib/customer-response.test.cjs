const test=require('node:test'),assert=require('node:assert/strict');
const {customerResponse,normalizeCustomerInput}=require('./customer-response.cjs');
function fixture(){return {
 dataComplete:true,fitmentComplete:false,timing:{totalMs:20},errors:[],
 stores:[{storeNumber:'1',address:'First St'},{storeNumber:'2',address:'Second St'}],
 storeCoverage:{expectedStoreIds:['1','2']},
 catalog:{complete:true,groups:[{id:'battery'}],stores:[{storeNumber:'1',partGroupId:'battery'},{storeNumber:'2',partGroupId:'battery'}]},
 parts:[{sku:'a',uniqueId:'variant-1',partNumber:'A1',name:'Battery',brand:'Brand',detailsComplete:true,fitment:{status:'conditional',notesByType:{Fitment:['AGM required']}}},{sku:'b',partNumber:'B1',detailsComplete:true}],
 inventory:[{sku:'a',storeNumber:'1',status:'observed',quantity:2,price:100,coreCharge:20,upfrontPrice:120},{sku:'a',storeNumber:'2',status:'observed',quantity:1,price:90,coreCharge:null,upfrontPrice:null},{sku:'b',storeNumber:'1',status:'observed',quantity:0,price:80},{sku:'b',storeNumber:'2',status:'observed',quantity:0,price:80}]
};}
const convert=r=>customerResponse(r,{requestId:'test-id',input:{component:'battery',vin:'A'.repeat(17)}});
test('customer rows contain live positive stock, sorted prices, core charges, locations and fitment restrictions',()=>{
 const out=convert(fixture());assert.equal(out.dataComplete,true);assert.equal(out.count,2);assert.deepEqual(out.parts.map(p=>p.price),[90,100]);assert.equal(out.coverage.storesChecked,2);
 assert.equal(out.parts[0].store.address,'Second St');assert.equal(out.parts[0].coreCharge,null);assert.equal(out.parts[0].upfrontPrice,null);
 assert.equal(out.parts[1].upfrontPrice,120);assert.deepEqual(out.parts[1].fitment[0].notes,{Fitment:['AGM required']});assert.equal(out.fitmentComplete,false);
});
test('retailer variants preserve qualifications without multiplying shared stock',()=>{
 const r=fixture();r.parts.push({...r.parts[0],uniqueId:'variant-2',brand:'Other brand',fitment:{status:'conditional',qualifiers:['Different equipment']}});
 const out=convert(r);assert.equal(out.count,2);assert.equal(out.parts[0].fitment.length,2);assert.equal(out.parts.reduce((sum,p)=>sum+p.quantity,0),3);
 assert.equal(out.parts[0].fitment[1].brand,'Other brand');assert.deepEqual(out.parts[0].fitment[1].qualifiers,['Different equipment']);
});
test('missing/unknown stock never becomes a complete empty result or a zero quantity',()=>{
 const r=fixture();r.inventory[1]={...r.inventory[1],status:'unknown',quantity:null};r.dataComplete=false;r.errors=[{code:'UPSTREAM_BLOCKED',message:'private upstream diagnostic'}];
 const out=convert(r);assert.equal(out.dataComplete,false);assert.equal(out.count,1);assert.deepEqual(out.coverage.uncheckedStoreIds,['2']);assert.equal(out.coverage.inventoryCellsObserved,3);assert.ok(!JSON.stringify(out).includes('private upstream diagnostic'));
});
test('coverage defects override an incorrect upstream complete flag',()=>{
 const r=fixture();r.inventory.pop();assert.equal(convert(r).dataComplete,false);
 const duplicate=fixture();duplicate.inventory.push({...duplicate.inventory[0]});const out=convert(duplicate);assert.equal(out.dataComplete,false);assert.equal(out.count,2);
});
test('fully searched empty catalog is a valid complete empty list',()=>{
 const r=fixture();r.parts=[];r.inventory=[];const out=convert(r);assert.equal(out.dataComplete,true);assert.deepEqual(out.parts,[]);assert.equal(out.coverage.storesChecked,2);assert.equal(out.coverage.inventoryCellsExpected,0);
});
test('customer input rejects unsupported filters instead of silently ignoring them',()=>{
 assert.deepEqual(normalizeCustomerInput({plate:'demo 123',state:'mi',component:' Battery '}),{plate:'DEMO123',state:'MI',component:'battery'});
 for(const extra of [{part_number:'specific'},{quantity:4},{city:'Detroit'},{state:'NC',plate:'DEMO'}])assert.throws(()=>normalizeCustomerInput({vin:'A'.repeat(17),component:'battery',...extra}));
 assert.throws(()=>normalizeCustomerInput([]));
});


test('missing store metadata or part details prevents complete customer data',()=>{
 const r=fixture();r.stores.pop();assert.equal(convert(r).dataComplete,false);
 const d=fixture();d.parts[0].detailsComplete=false;assert.equal(convert(d).dataComplete,false);
});
