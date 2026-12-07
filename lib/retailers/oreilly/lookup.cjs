const {normalizeLookupInput}=require('../../lookup-input.cjs');
const {parseCatalog,parseDetails,parseAvailability,assessCoverage}=require('./source.cjs');
const directory=require('./charlotte-stores.json');
const {withCartInventory,prepareCartInventory,inspectCart}=require('./cart-inventory.cjs');
const {workerPlan,laneStores}=require('./worker-plan.cjs');
const {createStoreReader}=require('./store-reader.cjs');
const {parseSingleUnitStores}=require('./neighbor-availability.cjs');
const {createCatalogReader}=require('./catalog-reader.cjs');
function fail(code){throw Object.assign(Error(code),{code});}
function normalizeInput(input){
 const allowed=new Set(['retailer','vin','plate','state','component','quantity']);
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!allowed.has(k)))fail('INVALID_INPUT');
 if(input.retailer!==undefined&&input.retailer!=='oreilly')fail('INVALID_RETAILER');
 const quantity=input.quantity===undefined?1:input.quantity;if(!Number.isSafeInteger(quantity)||quantity<1)fail('INVALID_QUANTITY');
 return {...normalizeLookupInput(input),retailer:'oreilly',quantity};
}
function vehicleSelection(data,input){
 const candidates=input.vin?data?.vins:data?.plates;
 if(input.vin&&data?.vinIsValid!==true)fail('VEHICLE_UNRESOLVED');
 if(!Array.isArray(candidates)||candidates.length!==1)fail('VEHICLE_AMBIGUOUS');
 const v=candidates[0];
 if(v.subModel?.length!==1||v.engine?.length!==1)fail('VEHICLE_AMBIGUOUS');
 if(!v.year||!v.makeId||!v.modelId||!v.subModel[0].id||!v.engine[0].id)fail('VEHICLE_UNRESOLVED');
 return {originalUrl:'/search?q='+encodeURIComponent(input.component),typeId:1,yearId:String(v.year),makeId:String(v.makeId),modelId:String(v.modelId),submodelId:v.subModel[0].id,engineId:v.engine[0].id};
}
async function settle(tasks){const results=await Promise.allSettled(tasks);const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;return results.map(r=>r.value);}
async function mapLimit(items,limit,fn){let next=0;const results=[];await settle(Array.from({length:Math.min(limit,items.length)},async()=>{while(next<items.length){const i=next++;results[i]=await fn(items[i],i);}}));return results;}
function selectionMatches(v,s){return v?.validated===true&&v.selected===true&&String(v.yearId)===s.yearId&&String(v.makeId)===s.makeId&&String(v.modelId)===s.modelId&&String(v.submodelId)===String(s.submodelId)&&String(v.engineId)===String(s.engineId)&&typeof v.vehicleId==='string';}
async function catalog(transport,storeId,vehicleId,component,routes=new Map()){
 const key=vehicleId+':'+component;
 const response=await transport.request(routes.get(key)||'/search?q='+encodeURIComponent(component));
 const first=parseCatalog(response.text,{storeId,vehicleId});
 // The site's own pagination component uses the final category URL + page=N.
 const pages=[first];
 if(first.totalPages>100)fail('OREILLY_PAGINATION_UNVERIFIED');
 for(let page=2;page<=first.totalPages;page++){
  const url=new URL(response.url);url.searchParams.set('page',String(page));
  const r=await transport.request(url.href);const parsed=parseCatalog(r.text,{storeId,vehicleId});
  if(parsed.total!==first.total||parsed.totalPages!==first.totalPages)fail('OREILLY_CATALOG_CHANGED');
  pages.push(parsed);
 }
 const parts=pages.flatMap(p=>p.parts);
 if(new Set(parts.map(p=>p.key)).size!==parts.length||parts.length!==first.total)fail('OREILLY_CATALOG_INCOMPLETE');
 routes.set(key,response.url);
 return {...first,parts,pagesRead:first.totalPages};
}
function priceValue(price,storeId){
 if(String(price?.storeId)!==String(storeId)||!Number.isFinite(price.price)||price.price<0)fail('OREILLY_PRICE_UNVERIFIED');
 const currency=typeof price.currency==='object'&&price.currency!==null?price.currency.currencyCode:(price.currency||'USD');
 if(currency!=='USD')fail('OREILLY_CURRENCY_UNSUPPORTED');
 return {price:price.price,currency,coreCharge:price.corePrice??null};
}
function limiter(limit){let active=0;const queue=[];function pump(){while(active<limit&&queue.length){const job=queue.shift();active++;Promise.resolve().then(job.fn).then(job.resolve,job.reject).finally(()=>{active--;pump();});}}return fn=>new Promise((resolve,reject)=>{queue.push({fn,resolve,reject});pump();});}
async function lookup(input,{workers,stores=directory.stores,concurrencyPerStore=3,detailConcurrency=3,cartSetup='individual',inventoryReadMode='serial',singleUnitMode='selected-store',catalogReadMode='serial',catalogConcurrency=3,catalogReaderFactory=createCatalogReader}={}){
 input=normalizeInput(input);const start=performance.now(),timing={},errors=[];
 const catalogs=[],availability=[],details=[],union=new Map(),detailTasks=new Map(),cartPreparations=new Map(),routes=new Map();let vehicle=null,parts=[];
 try{
  if(!['serial','parallel'].includes(catalogReadMode)||!Number.isSafeInteger(catalogConcurrency)||catalogConcurrency<1)fail('OREILLY_CATALOG_MODE_INVALID');
  if(catalogReadMode==='parallel'&&(workers?.length!==1||singleUnitMode!=='neighbor-stores'))fail('OREILLY_PARALLEL_CATALOG_CONFIG_INVALID');
  if(!['selected-store','neighbor-stores'].includes(singleUnitMode))fail('OREILLY_SINGLE_UNIT_MODE_INVALID');
  if(!['serial','parallel-fragments'].includes(inventoryReadMode))fail('OREILLY_READ_MODE_INVALID');
  const plan=workerPlan(workers,stores);
  if(new Set(workers.map(w=>w.sessionId)).size!==workers.length||workers.some(w=>!w.sessionId))fail('OREILLY_SESSION_ISOLATION_UNVERIFIED');
  if(workers.some(w=>w.cartUnusable))fail('OREILLY_CART_CLEANUP_REQUIRED');
  const leader=workers[0].transport,limitDetails=limiter(detailConcurrency);
  const decoded=await leader.json(input.vin?'/vehicle/vin/'+input.vin:'/vehicle/plate/'+input.plate+'/'+input.state+'/false');
  const selection=vehicleSelection(decoded,input);timing.vehicleDecodeMs=performance.now()-start;
  const selected=await settle(workers.map(async w=>{
   const r=await w.transport.json('/garage/add',selection);if(r.success!==true||!selectionMatches(r.garageItem,selection))fail('VEHICLE_MISMATCH');return r.garageItem;
  }));
  vehicle=selected[0];if(selected.some(v=>v.vehicleId!==vehicle.vehicleId))fail('VEHICLE_MISMATCH');
  timing.vehicleReadyMs=performance.now()-start;
  // Exclusive ownership lasts through all reads/cleanup. Check empty carts
  // alongside catalogs, without adding any part until the full union is known.
  if(input.quantity>1&&inventoryReadMode==='parallel-fragments')for(const w of workers){
   const task=prepareCartInventory({transport:w.transport,vehicleId:vehicle.vehicleId});
   task.catch(()=>{});cartPreparations.set(w,task);
  }
  const check=async(w,store,part,price)=>{
   const r=await w.transport.json('/stores/check-other-stores',{lineCode:part.lineCode,itemNumber:part.itemNumber,latitude:store.latitude,longitude:store.longitude,quantity:input.quantity});
   availability.push({...parseAvailability(r,{part,storeId:store.id,requestedQuantity:input.quantity}),...priceValue(price,store.id)});
  };
  const collectCatalog=c=>{
   catalogs.push(c);
   for(const part of c.parts){
    const existing=union.get(part.key);if(existing&&existing.sku!==part.sku)fail('OREILLY_PART_ID_CONFLICT');union.set(part.key,part);
    if(!detailTasks.has(part.key)){
     const task=limitDetails(async()=>{const r=await leader.request(part.productUrl);details.push(parseDetails(r.text,{key:part.key,vehicleId:vehicle.vehicleId}));});
     task.catch(()=>{});detailTasks.set(part.key,task);
    }
   }
  };
  if(catalogReadMode==='parallel'){
   const w=plan.catalogWorkers[0],ids=plan.catalogStores(w),first=ids[0];
   if(w.currentStoreId!==first){await w.transport.request('/stores/set-store',{storeId:Number(first)});w.currentStoreId=first;}
   collectCatalog(await catalog(w.transport,first,vehicle.vehicleId,input.component,routes));
   let reader,catalogFailure;
   try{
    reader=await catalogReaderFactory({page:w.page,transport:w.transport,stores,catalogUrl:routes.get(vehicle.vehicleId+':'+input.component)});
    await mapLimit(ids.slice(1),catalogConcurrency,async id=>{
     const scoped={request:path=>reader.request(id,path)};
     collectCatalog(await catalog(scoped,id,vehicle.vehicleId,input.component,routes));
    });
   }catch(e){w.currentStoreId=null;catalogFailure=e;}
   finally{if(reader)try{await reader.close();}catch(e){w.currentStoreId=null;if(catalogFailure)errors.push({code:e.code||'OREILLY_CATALOG_CLOSE_FAILED'});else catalogFailure=e;}}
   if(catalogFailure)throw catalogFailure;
   const unchanged=inspectCart((await w.transport.request('/cart')).text);
   if(unchanged.storeId!==first||unchanged.vehicleId!==vehicle.vehicleId){w.currentStoreId=null;fail('OREILLY_CATALOG_SESSION_CHANGED');}
   if(unchanged.itemCount||unchanged.items.length){w.cartUnusable=true;fail('OREILLY_CART_CLEANUP_REQUIRED');}
  }else await settle(plan.catalogWorkers.map(async w=>{
   for(const id of plan.catalogStores(w)){
    const store=stores.find(s=>String(s.id)===id);
    if(w.currentStoreId!==id){await w.transport.request('/stores/set-store',{storeId:Number(id)});w.currentStoreId=id;}
    const c=await catalog(w.transport,id,vehicle.vehicleId,input.component,routes);collectCatalog(c);
    if(input.quantity===1&&singleUnitMode==='selected-store')await mapLimit(c.parts,concurrencyPerStore,part=>check(w,store,part,part.price));
   }
  }));
  parts=[...union.values()];timing.catalogAndLocalInventoryMs=performance.now()-start;
  // Search every store, then check the UNION everywhere: a part missing from
  // one store's catalog must not silently disappear from that store's checks.
  if(input.quantity>1){
   const quantityStarted=performance.now();
   await settle(workers.map(async w=>{const subset=plan.partsFor(w,parts);if(!subset.length)return;const preparedCart=await cartPreparations.get(w);const reader=inventoryReadMode==='parallel-fragments'?await createStoreReader({page:w.page,transport:w.transport,stores}):null;try{const stats=await withCartInventory({transport:w.transport,parts:subset,setupMode:cartSetup,storeReader:reader,stores,preparedCart,requestedQuantity:input.quantity,vehicleId:vehicle.vehicleId,storeIds:laneStores(w),onUnusable:()=>{w.cartUnusable=true;},onStore:async(id,rows,storeReader)=>{
    w.currentStoreId=storeReader?null:id;
    const own=catalogs.find(c=>c.storeId===id),prices=new Map(own.parts.map(p=>[p.key,p.price]));
    const missing=plan.partsFor(w,parts).filter(p=>!prices.has(p.key));
    if(missing.length){const pairs=missing.map(({lineCode,itemNumber})=>({lineCode,itemNumber}));const payload={availabilityLineCodeItemNumbers:[],pricingLineCodeItemNumbers:pairs,shippingProducts:[]};const data=storeReader?await storeReader.json(id,'/product/pricing-availability/v2',payload):await w.transport.json('/product/pricing-availability/v2',payload);for(const p of missing)prices.set(p.key,data.pricingMap?.[p.lineCode+'-'+p.itemNumber]);}
    availability.push(...rows.map(row=>({...row,...priceValue(prices.get(row.key),id)})));
   }});timing.fragmentRetries=(timing.fragmentRetries||0)+(stats?.fragmentRetries||0);}finally{if(reader){w.currentStoreId=null;await reader.close();}}}));
   timing.quantitySetupInventoryAndCleanupMs=performance.now()-quantityStarted;
  }else if(singleUnitMode==='neighbor-stores'){
   const anchorWorker=plan.catalogWorkers[0],anchor=stores.find(s=>String(s.id)===String(anchorWorker.currentStoreId));
   if(!anchor)fail('OREILLY_STORE_MISMATCH');
   const batches=await mapLimit(parts,concurrencyPerStore,async part=>{
    const data=await anchorWorker.transport.json('/stores/check-other-stores',{lineCode:part.lineCode,itemNumber:part.itemNumber,latitude:anchor.latitude,longitude:anchor.longitude,quantity:1});
    return parseSingleUnitStores(data,{part,anchorId:anchor.id,stores,requestedQuantity:1});
   });
   const found=new Map(batches.flat().map(row=>[row.storeId+':'+row.key,row]));
   await settle(plan.catalogWorkers.map(async w=>{
    for(const id of plan.catalogStores(w)){
     const store=stores.find(s=>String(s.id)===id),own=catalogs.find(c=>c.storeId===id),prices=new Map(own.parts.map(p=>[p.key,p.price]));
     const missingPrices=parts.filter(p=>!prices.has(p.key)),missingRows=parts.filter(p=>!found.has(id+':'+p.key));
     if(missingPrices.length||missingRows.length){
      if(w.currentStoreId!==id){await w.transport.request('/stores/set-store',{storeId:Number(id)});w.currentStoreId=id;}
      if(missingPrices.length){const pairs=missingPrices.map(({lineCode,itemNumber})=>({lineCode,itemNumber}));const data=await w.transport.json('/product/pricing-availability/v2',{availabilityLineCodeItemNumbers:[],pricingLineCodeItemNumbers:pairs,shippingProducts:[]});for(const p of missingPrices)prices.set(p.key,data.pricingMap?.[p.lineCode+'-'+p.itemNumber]);}
      await mapLimit(missingRows,concurrencyPerStore,part=>check(w,store,part,prices.get(part.key)));
     }
     for(const part of parts){const row=found.get(id+':'+part.key);if(row)availability.push({...row,...priceValue(prices.get(part.key),id)});}
    }
   }));
  }else await settle(plan.catalogWorkers.map(async w=>{
   for(const id of plan.catalogStores(w)){
    const store=stores.find(s=>String(s.id)===id),own=catalogs.find(c=>c.storeId===id);
    const missing=parts.filter(p=>!own.parts.some(q=>q.key===p.key));if(!missing.length)continue;
    if(w.currentStoreId!==id){await w.transport.request('/stores/set-store',{storeId:Number(id)});w.currentStoreId=id;}
    const pairs=missing.map(({lineCode,itemNumber})=>({lineCode,itemNumber}));
    const r=await w.transport.json('/product/pricing-availability/v2',{availabilityLineCodeItemNumbers:[],pricingLineCodeItemNumbers:pairs,shippingProducts:[]});
    await mapLimit(missing,concurrencyPerStore,part=>check(w,store,part,r.pricingMap?.[part.lineCode+'-'+part.itemNumber]));
   }
  }));
 }catch(e){if(e.lookupError&&e.lookupError!==e.code)errors.push({code:e.lookupError});errors.push({code:e.code||'OREILLY_LOOKUP_FAILED'});}
 // Drain all reads even on failures before releasing the service's vehicle lock.
 try{await settle([...cartPreparations.values()]);}catch(e){if(!errors.some(x=>x.code===e.code))errors.push({code:e.code||'OREILLY_CART_PREPARATION_FAILED'});}
 try{await settle([...detailTasks.values()]);}catch(e){errors.push({code:e.code||'OREILLY_DETAILS_FAILED'});}
 parts=[...union.values()];
 const coverage=assessCoverage({storeIds:stores.map(s=>s.id),catalogs,parts,availability,details,requestedQuantity:input.quantity});
 errors.push(...coverage.errors);timing.totalMs=performance.now()-start;
 return {retailer:'oreilly',input,vehicle,stores,catalogs,parts,details,inventory:availability,coverage,dataComplete:coverage.dataComplete&&!errors.length,fitmentComplete:false,timing,errors};
}
// Session/garage mutations cannot overlap distinct lookups. Identical requests
// share only an in-flight result; inventory is never served from a cache.
class OreillyService{
 constructor(options){this.options=options;this.pending=null;}
 lookup(input){const normalized=normalizeInput(input),key=JSON.stringify(normalized);if(this.pending){if(this.pending.key!==key)return Promise.reject(Object.assign(Error('LOOKUP_BUSY'),{code:'LOOKUP_BUSY'}));return this.pending.task;}
  const entry={key};this.pending=entry;entry.task=lookup(normalized,this.options).finally(()=>{if(this.pending===entry)this.pending=null;});return entry.task;
 }
}
module.exports={lookup,normalizeInput,vehicleSelection,OreillyService,priceValue,selectionMatches,catalog,mapLimit,settle};
