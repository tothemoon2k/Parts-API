const {normalizeSelectedStore}=require('./normalize-inventory.cjs');
const {assessInventory}=require('./inventory-coverage.cjs');
function createInventoryProvider(workers,{concurrency=6,batchSize=27}={}){
  if(!Number.isInteger(batchSize)||batchSize<1||batchSize>27)throw Error('Inventory batch size must be between 1 and 27');
  return async function inventory({skus,stores,deadline,signal}){
    const started=performance.now(),rows=[],errors=[],timings=[];
    const selected=stores.map(s=>workers.find(w=>w.storeNumber===s.id&&w.ready&&!w.api.blocked&&!w.api.unavailable));
    if(selected.some(w=>!w))return {complete:false,rows:[],errors:[{code:'STORE_POOL_NOT_READY',message:'Every requested store must have an initialized, verified session before lookup',stores:stores.filter((s,i)=>!selected[i]).map(s=>s.id)}]};
    const chunks=[];for(let offset=0;offset<skus.length;offset+=batchSize)chunks.push(skus.slice(offset,offset+batchSize));
    let next=0,stopped=false;
    const inFlight=new Set();
    const onAbort=()=>{stopped=true;for(const worker of inFlight)worker.ready=false;};
    signal.addEventListener('abort',onAbort,{once:true});
    try{await Promise.all(Array.from({length:Math.min(concurrency,selected.length)},async()=>{
      while(next<selected.length&&!stopped&&!signal.aborted){
        const worker=selected[next++],storeStarted=performance.now(),storeTiming={storeNumber:worker.storeNumber,status:200,attemptErrors:[],batches:[]};
        for(const batch of chunks){
          if(stopped||signal.aborted)break;
          const remaining=Math.floor(deadline-performance.now());
          if(remaining<=0){stopped=true;storeTiming.status=0;errors.push({code:'DEADLINE_EXCEEDED',message:'Inventory deadline exceeded'});break;}
          const url='/ecomm/b2c/browse/v3/skus/price-availability/'+batch.join(',');
          try{
            inFlight.add(worker);
            const response=await worker.api.request(url,{label:'live-lookup-inventory',timeout:remaining,transportRetries:1});
            inFlight.delete(worker);
            storeTiming.batches.push({skuCount:batch.length,elapsedMs:response.elapsedMs,status:response.status});
            storeTiming.attemptErrors.push(...(response.attemptErrors||[]));
            if(response.status!==200)storeTiming.status=response.status||0;
            if(worker.api.blocked){worker.ready=false;stopped=true;errors.push({code:'UPSTREAM_BLOCKED',storeNumber:worker.storeNumber,message:'Retailer challenged inventory access'});break;}
            if(worker.api.unavailable){worker.ready=false;stopped=true;errors.push({code:'UPSTREAM_TRANSPORT_FAILED',storeNumber:worker.storeNumber,message:response.error});break;}
            if(response.status!==200){errors.push({code:'INVENTORY_REQUEST_FAILED',storeNumber:worker.storeNumber,message:response.error||'HTTP '+response.status});continue;}
            const normalized=normalizeSelectedStore(response.data,{storeNumber:worker.storeNumber,skus:batch,sourceUrl:'https://www.autozone.com'+url,observedAt:new Date().toISOString()});
            rows.push(...normalized.rows);
            if(!normalized.missingSkus.length&&normalized.rows.every(row=>row.status==='observed'))worker.lastVerifiedAt=Date.now();
            if(normalized.missingSkus.length)errors.push({code:'MISSING_SKUS',storeNumber:worker.storeNumber,skus:normalized.missingSkus});
          }catch(e){storeTiming.status=0;errors.push({code:'INVALID_INVENTORY_RESPONSE',storeNumber:worker.storeNumber,message:e.message});}
          finally{inFlight.delete(worker);}
        }
        storeTiming.elapsedMs=performance.now()-storeStarted;timings.push(storeTiming);
      }
    }));}finally{signal.removeEventListener('abort',onAbort);}
    const coverage=assessInventory({skus,stores,rows});
    return {complete:coverage.complete&&errors.length===0,rows,errors,timing:{elapsedMs:performance.now()-started,stores:timings}};
  };
}
module.exports={createInventoryProvider};
