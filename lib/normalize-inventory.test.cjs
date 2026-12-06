const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeSelectedStore,money}=require('./normalize-inventory.cjs');
const context={storeNumber:'121',skus:['1','2'],observedAt:'2026-12-05T11:00:00Z',sourceUrl:'captured-response'};
const fixture={preferredStoreNumber:'121',availabilityInfoVO:{skuId:'1',bopusQuantity:0,sthQuantity:999},skuPricingAndAvailability:{retailPrice:99,skuAvailabilityInfo:{storeRetailPrice:'289.99',storeCorePrice:'40.0',webRetailPrice:'99'}}};
test('uses explicit store price and pickup quantity, with separate core charge',()=>{
  const r=normalizeSelectedStore([fixture],context);assert.equal(r.rows[0].price,289.99);assert.equal(r.rows[0].quantity,0);assert.equal(r.rows[0].upfrontPrice,329.99);assert.deepEqual(r.missingSkus,['2']);
});
test('rejects wrong store response instead of silently labeling it',()=>assert.throws(()=>normalizeSelectedStore([{...fixture,preferredStoreNumber:'4889'}],context),/context mismatch/));
test('missing store price cannot fall back to online price',()=>{
  const row=structuredClone(fixture);delete row.skuPricingAndAvailability.skuAvailabilityInfo.storeRetailPrice;
  assert.equal(normalizeSelectedStore([row],context).rows[0].status,'unknown');
});
test('null, empty, invalid monetary values are unknown',()=>{for(const x of [null,undefined,'','abc',-1,Infinity])assert.equal(money(x),null);});
