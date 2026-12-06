const {assessInventory}=require('./inventory-coverage.cjs');
const ENDPOINT='https://request.usestring.ai/v1/integrations/autozone/store-stock';
const fail=code=>Object.assign(Error(code),{code});
function normalize(data,{store,items,receivedAt}){
 if(data?.envelopeVersion!==1||data.integration?.site!=='autozone'||data.integration?.action!=='store-stock'||!Array.isArray(data.data)||!Array.isArray(data.failures)||!Array.isArray(data.warnings))throw fail('INVENTORY_SCHEMA_INVALID');
 if(data.error||data.failures.length||data.warnings.length)throw fail('INVENTORY_PROVIDER_PARTIAL');
 const expected=new Set(items),seen=new Set();
 const rows=data.data.map(item=>{
  if(item.store!==store)throw fail('INVENTORY_STORE_MISMATCH');
  if(!expected.has(item.sku)||seen.has(item.sku))throw fail('INVENTORY_SKU_MISMATCH');
  seen.add(item.sku);
  // Do not replace unknown pickup quantities with ship-to-home or nearby stock,
  // nor replace a missing store price with an online price.
  const quantity=Number.isInteger(item.pickupQuantity)&&item.pickupQuantity>=0?item.pickupQuantity:null;
  const price=typeof item.storePrice==='number'&&Number.isFinite(item.storePrice)&&item.storePrice>=0?item.storePrice:null;
  const coreCharge=typeof item.corePrice==='number'&&Number.isFinite(item.corePrice)&&item.corePrice>=0?item.corePrice:null;
  return {sku:item.sku,storeNumber:store,status:quantity!==null&&price!==null?'observed':'unknown',quantity,price,coreCharge,
   upfrontPrice:price!==null&&coreCharge!==null?Math.round((price+coreCharge)*100)/100:null,
   warranty:null,storePickupAvailable:item.pickupAvailable??null,quantityKind:'retailer_reported_store_pickup_quantity',
   receivedAt,observedAt:null,sourceUrl:ENDPOINT,source:'String AutoZone integration',freshness:'provider_observation_time_not_supplied'};
 });
 if(seen.size!==expected.size)throw fail('INVENTORY_MISSING_SKUS');
 return rows;
}
function createStringInventoryProvider({apiKey,fetchImpl=fetch,concurrency=18,capture=()=>{}}={}){
 if(!apiKey)throw fail('INVENTORY_PROVIDER_KEY_MISSING');
 if(!Number.isInteger(concurrency)||concurrency<1||concurrency>18)throw fail('INVENTORY_CONCURRENCY_INVALID');
 return async({skus,stores,deadline,signal})=>{
  const started=performance.now(),rows=[],errors=[],timings=[],jobs=[];
  const items=[...new Set(skus.map(String))];
  if(items.some(x=>!/^\d+$/.test(x))||stores.some(x=>!/^\d{1,6}$/.test(String(x.id))))throw fail('INVENTORY_INPUT_INVALID');
  for(const store of stores)for(let offset=0;offset<items.length;offset+=27)jobs.push({store:String(store.id),items:items.slice(offset,offset+27)});
  let next=0,halt=false;
  await Promise.all(Array.from({length:Math.min(concurrency,jobs.length)},async()=>{
   while(next<jobs.length&&!halt&&!signal.aborted){
    const job=jobs[next++],t=performance.now(),remaining=Math.floor(deadline-t);
    if(remaining<=0){halt=true;errors.push({code:'DEADLINE_EXCEEDED'});break;}
    let status;
    try{
     // No automatic retries: each request may already have incurred a charge.
     const res=await fetchImpl(ENDPOINT,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify(job),signal:AbortSignal.any([signal,AbortSignal.timeout(remaining)])});
     status=res.status;
     if(!res.ok){if([401,402,403,429].includes(status))halt=true;throw fail('INVENTORY_PROVIDER_HTTP_'+status);}
     let data;try{data=await res.json();}catch{throw fail('INVENTORY_SCHEMA_INVALID');}
     const receivedAt=new Date().toISOString();
     capture({request:job,response:data,status,receivedAt,elapsedMs:performance.now()-t});
     rows.push(...normalize(data,{...job,receivedAt}));
    }catch(e){errors.push({code:e.code&&/^[A-Z0-9_]+$/.test(e.code)?e.code:signal.aborted||performance.now()>=deadline?'DEADLINE_EXCEEDED':'INVENTORY_PROVIDER_REQUEST_FAILED',storeNumber:job.store,skus:job.items});}
    finally{timings.push({storeNumber:job.store,skuCount:job.items.length,status,elapsedMs:performance.now()-t});}
   }
  }));
  const coverage=assessInventory({skus:items,stores,rows});
  return {complete:coverage.complete&&errors.length===0,rows,errors:[...errors,...coverage.errors],timing:{elapsedMs:performance.now()-started,stores:timings},freshnessVerified:false};
 };
}
module.exports={createStringInventoryProvider,normalize,ENDPOINT};
