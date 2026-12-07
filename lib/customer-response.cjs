const {assessInventory}=require('./inventory-coverage.cjs');
const {normalizeLookupInput}=require('./lookup-input.cjs');

function normalizeCustomerInput(input){
 if(input?.retailer==='oreilly')return require('./retailers/oreilly/lookup.cjs').normalizeInput(input);
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('A JSON object is required');
 const allowed=new Set(['vin','plate','state','component']);
 if(Object.keys(input).some(key=>!allowed.has(key)))throw Error('Supported fields: vin OR plate/state, plus component');
 return normalizeLookupInput(input);
}

// One SKU/store row, even when the retailer supplies multiple fitment variants.
function customerResponse(result,{requestId,input}){
 const stores=new Map((result.stores||[]).map(s=>[String(s.storeNumber),s]));
 const partsBySku=new Map();
 for(const part of result.parts||[]){
  const sku=String(part.sku);
  if(!partsBySku.has(sku))partsBySku.set(sku,[]);
  partsBySku.get(sku).push(part);
 }
 const expectedStoreIds=(result.storeCoverage?.expectedStoreIds||[...stores.keys()]).map(String);
 const skus=[...partsBySku.keys()];
 const inventory=result.inventory||[];
 const coverage=assessInventory({skus,stores:expectedStoreIds.map(id=>({id})),rows:inventory});
 const groups=result.catalog?.groups||[];
 const catalogChecked=store=>result.catalog?.complete===true&&groups.length>0&&groups.every(group=>(result.catalog.stores||[]).some(s=>String(s.storeNumber)===store&&String(s.partGroupId)===String(group.id)&&!s.error));
 const missingStores=new Set(coverage.missingCells.map(c=>String(c.storeNumber)));
 const checkedStoreIds=expectedStoreIds.filter(id=>catalogChecked(id)&&!missingStores.has(id));
 const valid=inventory.filter(row=>row.status==='observed'&&Number.isInteger(row.quantity)&&row.quantity>0&&Number.isFinite(row.price)&&row.price>=0);
 const seen=new Set(),parts=[];
 for(const row of valid){
  const sku=String(row.sku),storeId=String(row.storeNumber),key=sku+':'+storeId;
  const variants=partsBySku.get(sku),store=stores.get(storeId);
  if(!variants||!store||seen.has(key))continue;
  seen.add(key);
  const part=variants[0];
  parts.push({
   retailer:'autozone',sku,partNumber:part.partNumber,name:part.name,brand:part.brand??null,manufacturer:part.manufacturer??null,
   productUrl:part.url??null,images:part.images??null,description:part.description??null,features:part.features||[],specifications:part.specifications??null,
   fitment:variants.map(p=>({variantId:p.uniqueId??null,partNumber:p.partNumber,name:p.name,brand:p.brand??null,status:p.fitment?.status??'unknown',retailerStatus:p.fitment?.retailerStatus??null,position:p.fitment?.location??null,notes:p.fitment?.notesByType||{},qualifiers:p.fitment?.qualifiers||[],requestMatches:p.requestMatches||[],detailsComplete:p.detailsComplete===true})),
   store:{id:storeId,name:store.name,address:store.address,city:store.city,state:store.state,zip:store.zip,phone:store.phone??null,latitude:store.latitude??null,longitude:store.longitude??null,url:store.url??null,hours:store.hours??null,hoursFormat:store.hoursFormat??null,timezone:store.timezone??null},
   quantity:row.quantity,price:row.price,currency:'USD',coreCharge:row.coreCharge??null,upfrontPrice:row.upfrontPrice??null,taxIncluded:false,
   warranty:row.warranty??null,pickupAvailable:row.storePickupAvailable??null,observedAt:row.observedAt??null
  });
 }
 parts.sort((a,b)=>a.price-b.price||a.sku.localeCompare(b.sku)||a.store.id.localeCompare(b.store.id));
 const dataComplete=result.dataComplete===true&&coverage.complete&&checkedStoreIds.length===expectedStoreIds.length&&expectedStoreIds.length>0&&expectedStoreIds.every(id=>stores.has(id))&&(result.parts||[]).every(p=>p.detailsComplete===true)&&!(result.errors||[]).length;
 const errors=[...new Set((result.errors||[]).map(e=>e.code).filter(Boolean))].map(code=>({code,message:'Lookup could not verify all requested data.'}));
 if(!dataComplete&&!errors.length)errors.push({code:'INCOMPLETE_COVERAGE',message:'Lookup could not verify all requested data.'});
 const vehicle=result.vehicle;
 let callerIntents=[];try{callerIntents=require('./component-intent.cjs').parseComponentIntent(input.component);}catch{}
 return {
  requestId,input,vehicle:vehicle?{vin:vehicle.vin,name:vehicle.name,year:Number(vehicle.base?.year)||null,make:vehicle.display?.makeName??null,trim:vehicle.display?.subModelName??null,engine:vehicle.display?.engineName??null}:null,
  componentQuery:(result.componentQuery||[]).map(q=>({id:q.id,original:callerIntents.find(i=>i.id===q.id)?.original??q.original,category:q.category?.name??null,constraints:q.constraints||{},requestedAmounts:q.requestedAmounts||[]})),
  location:{city:'Charlotte',state:'NC',country:'US'},dataComplete,fitmentComplete:result.fitmentComplete===true,
  coverage:{retailer:'autozone',scope:result.storeCoverage?.scope??'Charlotte city stores only',storesExpected:expectedStoreIds.length,storesChecked:checkedStoreIds.length,checkedStoreIds,uncheckedStoreIds:expectedStoreIds.filter(id=>!checkedStoreIds.includes(id)),catalogParts:skus.length,inventoryCellsExpected:coverage.expectedCells,inventoryCellsObserved:coverage.observedCells,directoryVerifiedAt:result.storeCoverage?.directoryVerifiedAt??null},
  count:parts.length,sort:'price_ascending',lookupTimeMs:result.timing?.totalMs??null,parts,errors
 };
}
module.exports={normalizeCustomerInput,customerResponse};
