const fs=require('node:fs');
const path=require('node:path');
const {performance,monitorEventLoopDelay}=require('node:perf_hooks');
const {assessInventory}=require('./inventory-coverage.cjs');
const {withinDeadline}=require('./deadline.cjs');
const {readStoreCatalog}=require('./catalog-coverage.cjs');
const {catalogKey,selectProductDetails,fitmentEvidence}=require('./fitment-evidence.cjs');
const {normalizeLookupInput}=require('./lookup-input.cjs');
const GATEWAY='https://external-api.autozone.com';
const HEADERS={'accept':'application/json','sales-channel':'AZRMFWEB','x-requested-by':'MF'};
const {resolveCategory}=require('./components.cjs');
const {parseComponentIntent,assessRequirements}=require('./component-intent.cjs');

function vehicleFromPlate(row){
  const a=row.acesVehicleAttributes;
  if(!a?.year||!a.makeId||!a.modelId)throw Error('Vehicle response did not identify a base vehicle');
  const base={year:String(a.year),makeId:Number(a.makeId),modelId:Number(a.modelId),vehicleTypeId:Number(a.vehicleTypeId)};
  const questionIds={...a,...a.engineIds};
  for(const key of Object.keys(questionIds))if(!key.endsWith('Id')||['makeId','modelId','vehicleTypeId'].includes(key))delete questionIds[key];
  for(const key of Object.keys(questionIds))if(/^\d+$/.test(String(questionIds[key])))questionIds[key]=Number(questionIds[key]);
  return {name:row.vehicleName,vin:row.vin,base,questionIds,display:a};
}
function vehicleParams(vehicle){
  return {...vehicle.base,vehicleQuestions:Object.entries(vehicle.questionIds).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}:${v}`).join('||')};
}
function endpoint(route,params){
  const u=new URL(route,GATEWAY);for(const [k,v]of Object.entries(params))if(v!==undefined)u.searchParams.set(k,String(v));return u.href;
}
async function mapLimit(items,limit,fn){
  const output=Array(items.length);let next=0;
  await Promise.all(Array.from({length:Math.min(items.length,limit)},async()=>{while(next<items.length){const i=next++;try{output[i]=await fn(items[i],i);}catch(e){output[i]={error:e.message,code:e.code||'REQUEST_FAILED'};}}}));
  return output;
}
function makeTransport({deadline,events,signal,fetchImpl}){
  return async(url,label,options={})=>{
    const started=performance.now();const timeout=deadline-started;
    if(timeout<=0){const e=Error('Lookup deadline exceeded');e.code='DEADLINE_EXCEEDED';throw e;}
    let status,headersMs,bodyStarted;
    try{
      const response=await fetchImpl(url,{...options,headers:{...HEADERS,...(options.body?{'content-type':'application/json','pbs-search-engine':'test'}:{})},signal:AbortSignal.any([signal,AbortSignal.timeout(Math.max(1,Math.floor(timeout)))])});
      status=response.status;headersMs=performance.now()-started;bodyStarted=performance.now();const text=await response.text();const bodyMs=performance.now()-bodyStarted;let data;
      try{data=JSON.parse(text);}catch{const e=Error('Retailer returned non-JSON content');e.code='UPSTREAM_NON_JSON';throw e;}
      if(!response.ok){const e=Error(`Retailer HTTP ${status}`);e.code=[403,429].includes(status)?'UPSTREAM_BLOCKED':'UPSTREAM_ERROR';throw e;}
      events.push({label,url,method:options.method||'GET',requestBody:options.body,status,startedMs:started,headersMs,bodyMs,elapsedMs:performance.now()-started,response:data});return data;
    }catch(e){
      const code=e.name==='TimeoutError'||performance.now()>=deadline?'DEADLINE_EXCEEDED':e.cause?.code||e.code||'REQUEST_FAILED';
      events.push({label,url,status,headersMs,bodyMs:bodyStarted===undefined?undefined:performance.now()-bodyStarted,error:e.message,code,elapsedMs:performance.now()-started});
      throw Object.assign(Error(e.message),{code});
    }
  };
}
async function lookup(input,{inventoryProvider,timeoutMs=10000,concurrency=6,outputDirectory,fetchImpl=fetch}={}){
  const started=performance.now(),deadline=started+timeoutMs,controller=new AbortController(),events=[];
  const cpuStarted=process.cpuUsage(),loopDelay=monitorEventLoopDelay({resolution:20});loopDelay.enable();
  const output={input,complete:false,fitmentComplete:false,inventoryComplete:false,detailsComplete:false,errors:[],parts:[],inventory:[],timing:{}};
  const request=makeTransport({deadline,events,signal:controller.signal,fetchImpl});
  const mark=stage=>output.timing[stage]=Math.round((performance.now()-started)*10)/10;
  try{
    const normalized=normalizeLookupInput(input);
    const {plate,state,vin}=normalized;
    const intents=parseComponentIntent(normalized.component);
    const directory=JSON.parse(fs.readFileSync(path.join(__dirname,'charlotte-store-directory.json')));
    output.stores=directory.stores.map(s=>({storeNumber:s.id,name:s.locationName,address:s.address,city:s.city,state:s.state,zip:s.zip,phone:s.phone,latitude:s.displayLat,longitude:s.displayLng,hours:s.hours,hoursFormat:'retailer directory raw hours',timezone:s.timezone,url:s.websiteUrl}));
    output.storeCoverage={expectedStoreIds:directory.stores.map(s=>s.id),directoryVerifiedAt:directory.verifiedAt,scope:directory.scope};
    const plates=await request(endpoint('/sls/b2c/product-discovery-product-data/v2/vehicles/search-by-vin-or-license-plate',{...(vin?{vin}:{licensePlate:plate,state}),callingClient:'DIY-DESKTOP',country:'USA'}),vin?'vin':'plate');
    if(!Array.isArray(plates)||plates.length!==1){const e=Error('Vehicle lookup requires disambiguation');e.code='VEHICLE_AMBIGUOUS';throw e;}
    if(vin&&String(plates[0].vin||'').toUpperCase()!==vin){const e=Error('Retailer vehicle response did not match requested VIN');e.code='VEHICLE_MISMATCH';throw e;}
    const vehicle=vehicleFromPlate(plates[0]);output.vehicle=vehicle;mark('vehicleResolvedMs');
    await Promise.all(intents.map(async intent=>{intent.category=await resolveCategory(intent,{request,endpoint,vehicle});}));
    output.componentQuery=intents;
    mark('componentResolvedMs');
    const groups=[...new Map(intents.map(intent=>[intent.category.id,intent.category])).values()];
    const jobs=groups.flatMap(group=>directory.stores.map(store=>({store,group})));
    const catalogs=await mapLimit(jobs,concurrency,async({store,group})=>({
      ...await readStoreCatalog({storeNumber:store.id,request,pageUrl:pageNumber=>endpoint('/sls/b2c/product-discovery-browse-search-data/v2/product-shelves',{
        country:'USA',partGroupId:group.id,preview:false,pageNumber,recordsPerPage:24,storeId:store.id,partNumberSearch:false,ignoreVehicleSpecificProductsCheck:false,...vehicleParams(vehicle)
      })}),partGroupId:group.id
    }));
    if(catalogs.some(x=>x.error)){
      output.catalog={complete:false,stores:catalogs.map((catalog,index)=>({storeNumber:jobs[index].store.id,partGroupId:jobs[index].group.id,totalRecords:catalog.totalRecords,error:catalog.error||null,code:catalog.code||null}))};
      const e=Error('At least one store catalog is incomplete');e.code=catalogs.some(c=>c.code==='UPSTREAM_BLOCKED')?'UPSTREAM_BLOCKED':catalogs.some(c=>c.code==='DEADLINE_EXCEEDED')?'DEADLINE_EXCEEDED':'CATALOG_COVERAGE_INCOMPLETE';throw e;
    }
    const evidenceByPart=new Map();let excludedRecords=0;
    for(const catalog of catalogs)for(const record of catalog.records){
      const applicable=intents.filter(intent=>intent.category.id===catalog.partGroupId);
      const matches=applicable.map(intent=>assessRequirements(intent,record)).filter(match=>match.status!=='excluded');
      if(!matches.length){excludedRecords++;continue;}
      const key=catalogKey(record);if(!evidenceByPart.has(key))evidenceByPart.set(key,[]);
      evidenceByPart.get(key).push({storeNumber:catalog.storeNumber,record,componentIds:matches.map(m=>m.componentId)});
    }
    const unique=[...evidenceByPart.values()].map(rows=>rows[0].record);
    output.catalog={partGroupId:groups.length===1?groups[0].id:null,name:groups.map(g=>g.name).join(' + '),groups,totalRecords:unique.length,excludedStoreRecords:excludedRecords,stores:catalogs.map(({records,...summary})=>summary),complete:true,scope:'All pages for every requested category and Charlotte store; explicit conflicting requirements excluded'};mark('catalogReadyMs');
    const skus=[...new Set(unique.map(x=>x.itemId))];
    const inventoryPromise=!skus.length?Promise.resolve({complete:true,rows:[],errors:[],timing:{elapsedMs:0,stores:[],reason:'No matching catalog candidates'}}):inventoryProvider?inventoryProvider({skus,stores:directory.stores,vehicle,deadline,signal:controller.signal}):Promise.resolve({complete:false,rows:[],errors:[{code:'INVENTORY_PROVIDER_UNAVAILABLE',message:'Live per-store inventory provider is not ready'}]});
    const detailsPromise=mapLimit(unique,concurrency,item=>request(endpoint('/sls/b2c/product-discovery-product-data/v2/products',{country:'USA',preview:false,productDetailsPageUrl:item.productDetailsPageUrl,partGroupId:item.partGroupId,brandId:item.brandId,positionId:item.positionId??undefined,uniqueId:item.uniqueId,storeId:121,...vehicleParams(vehicle)}),`details-${item.itemId}`));
    const [details,inventory]=await withinDeadline(Promise.all([detailsPromise,inventoryPromise]),{deadline,controller});
    output.parts=unique.map((item,index)=>{
      const selected=selectProductDetails(item,details[index]?.pdpResults?.products),detailed=selected.product;
      const rows=evidenceByPart.get(catalogKey(item));
      const componentIds=new Set(rows.flatMap(row=>row.componentIds));
      const requestMatches=intents.filter(intent=>componentIds.has(intent.id)).map(intent=>assessRequirements(intent,item,detailed)).filter(match=>match.status!=='excluded');
      return {sku:item.itemId,uniqueId:item.uniqueId??null,requestMatches,partNumber:item.partNumber,brand:item.brandName,manufacturer:null,manufacturerStatus:'not supplied separately from brand',name:item.itemDescription,
        url:'https://www.autozone.com'+item.productDetailsPageUrl,images:detailed?.itemMediaUrl||{defaultItemImageUrl:item.productImageUrl},
        description:detailed?.marketingCopy??null,features:detailed?.featuresAndBenefits??[],specifications:detailed?.productAttributes??item.productAttributes,
        fitment:fitmentEvidence(item,evidenceByPart.get(catalogKey(item)),detailed),
        detailsComplete:!!detailed,detailError:details[index]?.error||selected.error};
    }).filter(part=>part.requestMatches.length>0);
    output.catalog.totalRecords=output.parts.length;
    const selectedSkus=[...new Set(output.parts.map(part=>part.sku))],selectedSkuSet=new Set(selectedSkus.map(String));
    output.componentRequirementsComplete=output.parts.every(part=>part.requestMatches.some(match=>match.status==='matches'));
    output.detailsComplete=output.parts.every(x=>x.detailsComplete);
    output.inventory=(inventory.rows||[]).filter(row=>selectedSkuSet.has(String(row.sku)));output.inventoryComplete=inventory.complete===true;
    output.inventoryTiming=inventory.timing;
    output.errors.push(...(inventory.errors||[]));
    if(!output.detailsComplete)output.errors.push({code:'PART_DETAILS_INCOMPLETE',message:'Some candidate details could not be verified; inspect per-part detailError'});
    const coverage=assessInventory({skus:selectedSkus,stores:directory.stores,rows:output.inventory});
    const {errors:coverageErrors,complete:coverageComplete,...coverageCounts}=coverage;
    Object.assign(output.storeCoverage,coverageCounts);output.errors.push(...coverageErrors);
    output.inventoryComplete=output.inventoryComplete&&coverageComplete;
    output.fitmentComplete=false;
    output.dataComplete=output.detailsComplete&&output.inventoryComplete&&output.catalog.complete;
    output.offers=output.inventory.filter(x=>x.status==='observed'&&x.quantity>0&&Number.isFinite(x.price)).sort((a,b)=>a.price-b.price||String(a.sku).localeCompare(String(b.sku))||String(a.storeNumber).localeCompare(String(b.storeNumber)));
    output.complete=output.detailsComplete&&output.inventoryComplete&&output.fitmentComplete;
    mark('dataReadyMs');
  }catch(e){output.errors.push({code:e.code||'LOOKUP_FAILED',message:e.message});}
  finally{controller.abort();loopDelay.disable();}
  const cpu=process.cpuUsage(cpuStarted);
  output.timing.runtime={eventLoopDelayMaxMs:Math.round(loopDelay.max/1e5)/10,cpuUserMs:cpu.user/1000,cpuSystemMs:cpu.system/1000};
  output.timing.totalMs=Math.round((performance.now()-started)*10)/10;
  output.timing.underTenSeconds=output.timing.totalMs<10000;
  output.timing.includes='Live vehicle lookup, catalog, full part-details requests and inventory provider; store directory loaded locally, no cached plate/catalog/stock responses';
  // Include serialization cost in the measured result before final serialization.
  JSON.stringify(output);output.timing.totalMs=Math.round((performance.now()-started)*10)/10;
  output.timing.underTenSeconds=output.timing.totalMs<10000;
  if(outputDirectory){fs.mkdirSync(outputDirectory,{recursive:true,mode:0o700});fs.writeFileSync(path.join(outputDirectory,'result.json'),JSON.stringify(output,null,2),{mode:0o600});fs.writeFileSync(path.join(outputDirectory,'requests-responses.json'),JSON.stringify(events,null,2),{mode:0o600});}
  return output;
}
module.exports={lookup,vehicleFromPlate,vehicleParams,endpoint,mapLimit};
if(require.main===module){
  const [plate='LHZ2641',state='NC',component='alternator']=process.argv.slice(2);
  lookup({plate,state,component},{outputDirectory:path.join(__dirname,'lookup-'+Date.now())}).then(r=>console.log(JSON.stringify({complete:r.complete,parts:r.parts.length,detailsComplete:r.detailsComplete,inventoryComplete:r.inventoryComplete,timing:r.timing,errors:r.errors},null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
