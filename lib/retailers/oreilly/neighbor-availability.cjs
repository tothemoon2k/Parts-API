const {parseAvailability}=require('./source.cjs');
function fail(code){throw Object.assign(Error(code),{code});}
// This endpoint proves only one sale unit. Missing neighbors must be queried
// separately; absence from a geographic search is not an out-of-stock result.
function parseSingleUnitStores(data,{part,anchorId,stores,requestedQuantity}){
 if(requestedQuantity!==1)fail('OREILLY_NEIGHBOR_QUANTITY_UNVERIFIED');
 if(String(data?.selectedStore?.storeData?.id)!==String(anchorId))fail('OREILLY_STORE_MISMATCH');
 if(!Array.isArray(data.searchedStores))fail('OREILLY_NEIGHBOR_RESPONSE_INVALID');
 const expected=new Map(stores.map(s=>[String(s.id),s])),seen=new Set(),rows=[];
 for(const entry of [data.selectedStore,...data.searchedStores]){
  const id=String(entry?.storeData?.id);
  if(!/^\d+$/.test(id)||seen.has(id))fail('OREILLY_NEIGHBOR_STORE_INVALID');
  seen.add(id);const store=expected.get(id);if(!store)continue;
  if(entry.storeData.latitude!==store.latitude||entry.storeData.longitude!==store.longitude)fail('OREILLY_STORE_MISMATCH');
  rows.push(parseAvailability({selectedStore:entry},{part,storeId:id,requestedQuantity:1}));
 }
 return rows;
}
module.exports={parseSingleUnitStores};
