function fail(code){throw Object.assign(Error(code),{code});}
function laneStores(worker){return (worker.storeIds||[worker.storeId]).map(String);}
function workerPlan(workers,stores){
 if(!workers?.length)fail('OREILLY_POOL_INCOMPLETE');
 const expected=new Set(stores.map(s=>String(s.id)));
 for(const w of workers){
  const ids=laneStores(w),count=w.shardCount??1,index=w.shardIndex??0;
  if(!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!expected.has(id)))fail('OREILLY_POOL_INCOMPLETE');
  if(!Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(index)||index<0||index>=count)fail('OREILLY_SHARDS_INVALID');
 }
 for(const id of expected){
  const owners=workers.filter(w=>laneStores(w).includes(id));
  if(!owners.length)fail('OREILLY_POOL_INCOMPLETE');
  const group=laneStores(owners[0]).slice().sort().join(',');
  if(owners.some(w=>(w.shardCount??1)!==owners.length||laneStores(w).slice().sort().join(',')!==group)||new Set(owners.map(w=>w.shardIndex??0)).size!==owners.length)fail('OREILLY_POOL_INCOMPLETE');
 }
 const explicitCatalog=workers.some(w=>w.catalogStoreIds!==undefined);
 const catalogStores=w=>explicitCatalog?w.catalogStoreIds.map(String):((w.shardIndex??0)===0?laneStores(w):[]);
 if(explicitCatalog){
  if(workers.some(w=>!Array.isArray(w.catalogStoreIds)))fail('OREILLY_CATALOG_ASSIGNMENTS_INVALID');
  const ids=workers.flatMap(catalogStores);
  if(ids.length!==expected.size||new Set(ids).size!==expected.size||ids.some(id=>!expected.has(id)))fail('OREILLY_CATALOG_ASSIGNMENTS_INVALID');
 }
 return {catalogStores,catalogWorkers:workers.filter(w=>catalogStores(w).length),partsFor:(worker,parts)=>parts.filter((_,i)=>i%(worker.shardCount??1)===(worker.shardIndex??0))};
}
module.exports={workerPlan,laneStores};
