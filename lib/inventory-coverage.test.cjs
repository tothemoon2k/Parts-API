const test=require('node:test'),assert=require('node:assert/strict');
const {assessInventory}=require('./inventory-coverage.cjs');
const input={skus:['1','2'],stores:[{id:'121'},{id:'4889'}]};
const cell=(sku,storeNumber,quantity=0)=>({sku,storeNumber,quantity,price:299.99,status:'observed'});
const full=[cell('1','121',1),cell('2','121'),cell('1','4889'),cell('2','4889')];
test('explicit zero stock counts as an observation',()=>assert.equal(assessInventory({...input,rows:full}).complete,true));
test('missing store is unknown rather than zero',()=>{
  const r=assessInventory({...input,rows:full.slice(0,2)});assert.equal(r.complete,false);assert.equal(r.missingCells.length,2);
});
test('wrong store and duplicate cannot inflate coverage',()=>{
  const r=assessInventory({...input,rows:[...full.slice(0,2),full[0],cell('1','9999')]});
  assert.equal(r.observedCells,2);assert.equal(r.complete,false);assert.equal(r.errors.length,2);
});
test('unknown quantity or absent price is not complete',()=>{
  for(const change of [{quantity:null},{quantity:-1},{quantity:0.5},{price:undefined},{price:NaN},{status:'failed'}]){
    assert.equal(assessInventory({...input,rows:[{...full[0],...change},...full.slice(1)]}).complete,false);
  }
});
