const {normalizeSelectedStore}=require('./normalize-inventory.cjs');
const {assessInventory}=require('./inventory-coverage.cjs');
function createInventoryProvider(workers,{concurrency=6}={}){
  return async function inventory({skus,stores,deadline,signal}){
    const started=performance.now(),rows=[],errors=[],timings=[];
    const selected=stores.map(s=>workers.find(w=>w.storeNumber===s.id&&w.ready&&!w.api.blocked&&!w.api.unavailable));
    if(selected.some(w=>!w))return {complete:false,rows:[],errors:[{code:'STORE_POOL_NOT_READY',message:'Every requested store must have an initialized, verified session before lookup',stores:stores.filter((s,i)=>!selected[i]).map(s=>s.id)}]};
    const url='/ecomm/b2c/browse/v3/skus/price-availability/'+skus.join(',');
    let next=0,stopped=false;
    const inFlight=new Set();
    // The lookup deadline can fire before Chrome reports its fetch timeout.
    // Quarantine pending sessions synchronously so recovery sees them immediately.
    const onAbort=()=>{stopped=true;for(const worker of inFlight)worker.ready=false;};
    signal.addEventListener('abort',onAbort,{once:true});
    try{await Promise.all(Array.from({length:Math.min(concurrency,selected.length)},async()=>{
      while(next<selected.length&&!stopped&&!signal.aborted){
        const worker=selected[next++],remaining=Math.floor(deadline-performance.now());
        if(remaining<=0){stopped=true;errors.push({code:'DEADLINE_EXCEEDED',message:'Inventory deadline exceeded'});break;}
        try{
          inFlight.add(worker);
          const response=await worker.api.request(url,{label:'live-lookup-inventory',timeout:remaining,transportRetries:1});
          inFlight.delete(worker);
          timings.push({storeNumber:worker.storeNumber,elapsedMs:response.elapsedMs,status:response.status,attemptErrors:response.attemptErrors||[]});
          if(worker.api.blocked){worker.ready=false;stopped=true;errors.push({code:'UPSTREAM_BLOCKED',storeNumber:worker.storeNumber,message:'Retailer challenged inventory access'});continue;}
          if(worker.api.unavailable){worker.ready=false;stopped=true;errors.push({code:'UPSTREAM_TRANSPORT_FAILED',storeNumber:worker.storeNumber,message:response.error});continue;}
          if(response.status!==200){errors.push({code:'INVENTORY_REQUEST_FAILED',storeNumber:worker.storeNumber,message:response.error||'HTTP '+response.status});continue;}
          const normalized=normalizeSelectedStore(response.data,{storeNumber:worker.storeNumber,skus,sourceUrl:'https://www.autozone.com'+url,observedAt:new Date().toISOString()});
          rows.push(...normalized.rows);
          if(normalized.missingSkus.length)errors.push({code:'MISSING_SKUS',storeNumber:worker.storeNumber,skus:normalized.missingSkus});
        }catch(e){errors.push({code:'INVALID_INVENTORY_RESPONSE',storeNumber:worker.storeNumber,message:e.message});}
        finally{inFlight.delete(worker);}
      }
    }));}finally{signal.removeEventListener('abort',onAbort);}
    const coverage=assessInventory({skus,stores,rows});
    return {complete:coverage.complete&&errors.length===0,rows,errors,timing:{elapsedMs:performance.now()-started,stores:timings}};
  };
}
module.exports={createInventoryProvider};
