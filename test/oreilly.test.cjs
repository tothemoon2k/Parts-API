const test=require('node:test'),assert=require('node:assert/strict');
const {parseCatalog,parseDetails,parseAvailability,assessCoverage}=require('../lib/retailers/oreilly/source.cjs');
const {normalizeInput,vehicleSelection,lookup,OreillyService,priceValue}=require('../lib/retailers/oreilly/lookup.cjs');
const {customerResponse}=require('../lib/retailers/oreilly/customer-response.cjs');
const pair={lineCode:'ABC',itemNumber:'PART1'},part={...pair,key:'ABC|PART1',sku:'123'};
test('retailer currency objects normalize to the customer currency code and reject unsupported currencies',()=>{
 assert.deepEqual(priceValue({storeId:'1801',price:20,corePrice:5,currency:{currencyCode:'USD',symbol:'$'}},'1801'),{price:20,currency:'USD',coreCharge:5});
 for(const currency of [{currencyCode:'CAD'},{symbol:'$'},'EUR'])assert.throws(()=>priceValue({storeId:'1801',price:20,currency},'1801'),/OREILLY_CURRENCY_UNSUPPORTED/);
});
function availability(storeId,now=false){return {selectedStore:{storeData:{id:storeId},pickupAvailability:{availPickup:true,inStoreNow:now,pickupTime:now?'now':'Tuesday'}},searchedStores:[{storeData:{id:'other'},pickupAvailability:{availPickup:true,inStoreNow:true}}]};}
function root(storeId){return `<script>window._ost = ${JSON.stringify({selectedStore:{id:storeId},selectedVehicle:{vehicleId:'v1'}})}</script>`;}
function catalog(storeId){return root(storeId)+`<script>window._ost.totalResults = 1;\nwindow._ost.totalPages = 1;</script><article class="js-product"><a class="js-product-link" href="/detail/part1"></a><script>var broadleafProductId = 123;
window[\`_\${broadleafProductId}_lineCodeItemNumber\`] = ${JSON.stringify(pair)};
window[\`_\${broadleafProductId}_name\`] = 'Test alternator';
window[\`_\${broadleafProductId}_pricing\`] = ${JSON.stringify({storeId,price:20,corePrice:5,currency:'USD'})};
window[\`_\${broadleafProductId}_fitDescription\`] = [{footNoteDescription:'Without DVD'}];
</script></article>`;}
function detail(storeId){return root(storeId)+`<script>window._ost.lineCodeItemNumber = ${JSON.stringify(pair)};
window._ost.epcAttributesSorted = [{attributeKey:{description:'Voltage'},attributeValue:{description:'12 V'}}];
window._ost.applicationFitDetailsRemade = [{footNoteDescription:'Without DVD',perCarQuantity:1}];
window._ost.name = 'Test alternator';
window._ost.pricing = ${JSON.stringify({storeId,price:20})};
</script>`;}
function fixture({failStore,delayStore,onSettled=()=>{}}={}){const stores=Array.from({length:9},(_,i)=>({id:String(i+1),latitude:35,longitude:-80})),calls=[];
 const workers=stores.map(store=>({storeId:store.id,sessionId:'isolated-'+store.id,transport:{async json(path,body){calls.push({store:store.id,path,body});if(path.startsWith('/vehicle/'))return {plates:[{year:'2010',makeId:'2',modelId:'3',subModel:[{id:4}],engine:[{id:5}]}]};if(path==='/garage/add')return {success:true,garageItem:{validated:true,selected:true,yearId:2010,makeId:2,modelId:3,submodelId:4,engineId:5,vehicleId:'v1'}};
 if(store.id===delayStore){await new Promise(r=>setTimeout(r,30));onSettled();}if(store.id===failStore)throw Object.assign(Error('blocked'),{code:'UPSTREAM_BLOCKED'});return availability(store.id,store.id==='1');},async request(path){return {url:'https://www.oreillyauto.com'+path,text:path.startsWith('/search')?catalog(store.id):detail(store.id)};}}}));return {stores,workers,calls};}
const input={plate:'TEST123',state:'NC',component:'alternator',quantity:1};
test('quantity is a positive integer in retailer sale units',()=>{assert.equal(normalizeInput({...input,quantity:undefined}).quantity,1);for(const quantity of [0,-1,1.1,'17',null,Infinity]){assert.throws(()=>normalizeInput({...input,quantity}));}assert.throws(()=>normalizeInput({...input,extra:true}));});
test('multi-unit flags stay unverified; neighbours and future pickup never prove fulfillment',()=>{const row=parseAvailability(availability('1'),{part,storeId:'1',requestedQuantity:17});assert.equal(row.canFulfillNow,null);assert.equal(row.quantityVerified,false);assert.equal(row.reportedInStoreNow,false);assert.equal(row.pickupAvailable,true);assert.equal(row.quantity,null);assert.equal(row.requestedQuantity,17);assert.equal(row.requestedQuantityUnit,'retailer_sale_unit');assert.throws(()=>parseAvailability(availability('1'),{part,storeId:'other',requestedQuantity:17}),/STORE_MISMATCH/);});
test('unknown availability cannot become a negative or positive fulfillment answer',()=>{const a=availability('1');delete a.selectedStore.pickupAvailability.inStoreNow;assert.throws(()=>parseAvailability(a,{part,storeId:'1',requestedQuantity:1}),/UNKNOWN/);});
test('catalog parser verifies store and vehicle and does not execute scripts',()=>{assert.equal(parseCatalog(catalog('1'),{storeId:'1',vehicleId:'v1'}).parts[0].key,part.key);assert.throws(()=>parseCatalog(catalog('1'),{storeId:'2'}),/STORE_MISMATCH/);assert.throws(()=>parseCatalog(catalog('1'),{vehicleId:'v2'}),/VEHICLE_MISMATCH/);assert.throws(()=>parseCatalog('<script>window._ost = (()=>{throw 1})()</script>'),/DATA_INVALID/);});
test('per-car quantity remains a fitment note, never stock',()=>{const d=parseDetails(detail('1'),{key:part.key,vehicleId:'v1'});assert.equal(d.quantity,null);assert.equal(d.fitment[0].perCarQuantity,1);assert.throws(()=>parseDetails(detail('1'),{key:'wrong'}),/PART_MISMATCH/);});
test('ambiguous engine lookup is rejected',()=>{assert.throws(()=>vehicleSelection({plates:[{subModel:[{id:1}],engine:[{id:1},{id:2}]}]},input),/AMBIGUOUS/);});
test('full nine-store lookup verifies every cell, retains conditional fitment and sorts available rows',async()=>{const options=fixture(),r=await lookup(input,options);assert.equal(r.dataComplete,true);assert.equal(r.coverage.inventoryCellsExpected,9);assert.equal(r.inventory.length,9);assert.equal(options.calls.filter(c=>c.path==='/stores/check-other-stores'&&c.body.quantity===1).length,9);const response=customerResponse(r,{requestId:'test'});assert.equal(response.parts.length,1);assert.equal(response.parts[0].quantity,null);assert.equal(response.parts[0].requestedQuantity,1);assert.equal(response.parts[0].fitment.status,'conditional');assert.equal(response.fitmentComplete,false);});
test('missing store session or shared session rejects lookup before any requests',async()=>{const options=fixture();options.workers[1].sessionId=options.workers[0].sessionId;const r=await lookup(input,options);assert.equal(r.dataComplete,false);assert.equal(options.calls.length,0);assert.equal(r.errors[0].code,'OREILLY_SESSION_ISOLATION_UNVERIFIED');});
test('coverage requires prices, matching quantities, details and every catalog page',()=>{const base={storeIds:['1'],catalogs:[{storeId:'1',parts:[part],total:1,totalPages:1,pagesRead:1}],parts:[part],details:[part],availability:[{key:part.key,storeId:'1',canFulfillNow:false,quantityVerified:true,fulfillmentSource:'retailer_single_unit_availability',requestedQuantity:1,price:20}],requestedQuantity:1};assert.equal(assessCoverage(base).dataComplete,true);for(const change of [{details:[]},{availability:[{...base.availability[0],price:null}]},{requestedQuantity:17},{catalogs:[{...base.catalogs[0],totalPages:2}]}])assert.equal(assessCoverage({...base,...change}).dataComplete,false);});
test('failed parallel requests finish before another vehicle can mutate sessions',async()=>{let settled=false;const service=new OreillyService(fixture({failStore:'1',delayStore:'2',onSettled:()=>settled=true}));const first=service.lookup(input);assert.equal(service.lookup(input),first);await assert.rejects(service.lookup({...input,component:'battery'}),/LOOKUP_BUSY/);const r=await first;assert.equal(settled,true);assert.equal(r.dataComplete,false);assert.ok(r.errors.some(e=>e.code==='UPSTREAM_BLOCKED'));assert.equal(service.pending,null);});

test('pagination reads every page and rejects duplicate or drifting results',async()=>{
 const {catalog:readCatalog}=require('../lib/retailers/oreilly/lookup.cjs');
 const first=catalog('1').replace('totalResults = 1','totalResults = 2').replace('totalPages = 1','totalPages = 2');
 const second=first.replace(/PART1/g,'PART2').replace('broadleafProductId = 123','broadleafProductId = 124');const calls=[];
 const transport={request:async path=>{calls.push(path);return {url:'https://www.oreillyauto.com/shop/alternator?q=alternator',text:calls.length===1?first:second};}};
 const c=await readCatalog(transport,'1','v1','alternator');assert.equal(c.parts.length,2);assert.equal(c.pagesRead,2);assert.match(calls[1],/page=2/);
 await assert.rejects(readCatalog({request:async()=>({url:'https://www.oreillyauto.com/shop/alternator',text:first})},'1','v1','alternator'),/CATALOG_INCOMPLETE/);
});
test('grouped lanes serialize store changes and check all nine store identities',async()=>{
 const stores=Array.from({length:9},(_,i)=>({id:String(i+1),latitude:35,longitude:-80}));
 const workers=[0,1].map(lane=>{let selectedStore;return {sessionId:'session'+lane,storeIds:stores.filter((_,i)=>i%2===lane).map(s=>s.id),transport:{
  async request(path,body){if(path==='/stores/set-store'){selectedStore=String(body.storeId);return {text:''};}return {url:'https://www.oreillyauto.com/search',text:path.includes('/detail/')?detail(selectedStore):catalog(selectedStore)};},
  async json(path,body){if(path.startsWith('/vehicle/'))return {plates:[{year:'2010',makeId:'2',modelId:'3',subModel:[{id:4}],engine:[{id:5}]}]};if(path==='/garage/add')return {success:true,garageItem:{validated:true,selected:true,yearId:2010,makeId:2,modelId:3,submodelId:4,engineId:5,vehicleId:'v1'}};const before=selectedStore;await new Promise(r=>setTimeout(r,2));assert.equal(selectedStore,before,'a store changed while its inventory request was active');return availability(selectedStore);}
 }};});const r=await lookup(input,{stores,workers});assert.equal(r.dataComplete,true);assert.equal(r.inventory.length,9);assert.equal(new Set(r.inventory.map(r=>r.storeId)).size,9);
});

test('catalog union is checked in stores whose own catalog omitted a part',async()=>{
 const f=fixture();f.stores=f.stores.slice(0,2);f.workers=f.workers.slice(0,2);const secondPair={lineCode:'ABC',itemNumber:'PART2'};
 for(const [index,w] of f.workers.entries()){
  const json=w.transport.json,request=w.transport.request;
  w.transport.json=async(path,body)=>{if(path==='/product/pricing-availability/v2'){f.calls.push({store:w.storeId,path,body});return {pricingMap:Object.fromEntries(body.pricingLineCodeItemNumbers.map(p=>[p.lineCode+'-'+p.itemNumber,{storeId:w.storeId,price:25,currency:'USD'}]))};}return json(path,body);};
  w.transport.request=async path=>{const r=await request(path);if(index===1&&path.startsWith('/search'))return {...r,text:r.text.replace(/PART1/g,'PART2').replace('broadleafProductId = 123','broadleafProductId = 124').replace('/detail/part1','/detail/part2')};if(path.includes('part2'))return {...r,text:r.text.replace(/PART1/g,'PART2')};return r;};
 }
 const r=await lookup(input,f);assert.equal(r.dataComplete,true);assert.equal(r.parts.length,2);assert.equal(r.inventory.length,4);assert.equal(f.calls.filter(c=>c.path==='/product/pricing-availability/v2').length,2);
});
test('customer serializer rejects optimistic complete flags and duplicate cells',async()=>{
 const r=await lookup(input,fixture());r.inventory.push({...r.inventory[0]});assert.equal(customerResponse(r).dataComplete,false);
 const s=await lookup(input,fixture());s.details=[];assert.equal(customerResponse(s).dataComplete,false);
});
test('failed detail reads are drained before releasing the vehicle lock',async()=>{
 const f=fixture();let finished=false;const request=f.workers[0].transport.request;f.workers[0].transport.request=async(path,...args)=>{if(path.includes('/detail/')){await new Promise(r=>setTimeout(r,25));finished=true;throw Error('detail unavailable');}return request(path,...args);};
 const service=new OreillyService(f);const r=await service.lookup(input);assert.equal(finished,true);assert.equal(service.pending,null);assert.equal(r.dataComplete,false);
});

test('retailer true for an excessive quantity does not prove multi-unit fulfillment',()=>{
 const row=parseAvailability(availability('1',true),{part,storeId:'1',requestedQuantity:999});assert.equal(row.reportedInStoreNow,true);assert.equal(row.canFulfillNow,null);assert.equal(row.quantityVerified,false);assert.equal(row.fulfillmentSource,null);
});
test('generic stock flags never validate multi-unit coverage',()=>{
 const base={storeIds:['1'],catalogs:[{storeId:'1',parts:[part],total:1,totalPages:1,pagesRead:1}],parts:[part],details:[part],availability:[{key:part.key,storeId:'1',canFulfillNow:true,quantityVerified:true,fulfillmentSource:'retailer_single_unit_availability',requestedQuantity:17,price:20}],requestedQuantity:17};
 assert.equal(assessCoverage(base).dataComplete,false);
 assert.equal(assessCoverage({...base,availability:[{...base.availability[0],fulfillmentSource:'retailer_cart_quantity_validation'}]}).dataComplete,true);
});

test('explicit universal products may omit vehicle notes without claiming vehicle-specific fitment',()=>{
 const html=detail('1').replace("window._ost.applicationFitDetailsRemade = [{footNoteDescription:'Without DVD',perCarQuantity:1}];", "window._ost.isProductUniversal = true;\nwindow._ost.applicationFitDetailsRemade = null;");
 const d=parseDetails(html,{key:part.key,vehicleId:'v1'});assert.equal(d.universal,true);assert.deepEqual(d.fitment,[]);
 assert.throws(()=>parseDetails(html.replace('isProductUniversal = true','isProductUniversal = false')),/DETAILS_INCOMPLETE/);
});

test('separate catalog assignments and shared store groups preserve multi-unit coverage on repeated lookups',async()=>{
 const stores=Array.from({length:9},(_,i)=>({id:String(i+1),latitude:35,longitude:-80}));const carts=[];
 const workers=stores.map((store,index)=>{let selected=store.id,items=[],next=100;const order={};carts.push(()=>items.length);
  const cart=()=>`<script>window._ost = ${JSON.stringify({selectedStore:{id:selected},selectedVehicle:{vehicleId:'v1'},user:{isLoggedIn:false,isAccountUser:false},cart:{itemCount:items.reduce((n,i)=>n+i.quantity,0)}})}</script>`+items.map(i=>`<article class="js-cart-item is-pickup" data-id="${i.sku}" data-itemid="${i.id}" data-itemlinecode="ABC" data-itemnumber="${i.itemNumber}"><input name="productId" value="${i.sku}"><input name="orderItemId" value="${i.id}"><input name="preUpdateQuantity" value="${i.quantity}"><input name="quantity" value="${i.quantity}"><script>window._${i.sku}_availPickup = true;\nwindow._${i.sku}_inStoreNow = ${Number(selected)>=6};\nwindow._${i.sku}_pickupTime = null;</script></article>`).join('');
  return{sessionId:'session-'+index,catalogStoreIds:[store.id],storeIds:stores.slice(Math.floor(index/3)*3,Math.floor(index/3)*3+3).map(s=>s.id),shardIndex:index%3,shardCount:3,transport:{
   async request(path,body){
    if(path==='/stores/set-store'){selected=String(body.storeId);return{text:''};}
    if(path==='/cart/empty'){items=[];return{text:cart()};}if(path==='/cart')return{text:cart()};
    if(path.includes('/detail/')){const number=path.match(/part(\d)/)[1];return{text:detail(selected).replace(/PART1/g,'PART'+number)};}
    const first=catalog(selected),head=first.slice(0,first.indexOf('<article')).replace('totalResults = 1','totalResults = 3'),article=first.slice(first.indexOf('<article'));
    return{url:'https://www.oreillyauto.com/search',text:head+[1,2,3].map(n=>article.replace(/PART1/g,'PART'+n).replace('/detail/part1','/detail/part'+n).replace('broadleafProductId = 123','broadleafProductId = '+(122+n))).join('')};
   },
   async json(path,body){
    if(path.startsWith('/vehicle/'))return{plates:[{year:'2010',makeId:'2',modelId:'3',subModel:[{id:4}],engine:[{id:5}]}]};
    if(path==='/garage/add')return{success:true,garageItem:{validated:true,selected:true,yearId:2010,makeId:2,modelId:3,submodelId:4,engineId:5,vehicleId:'v1'}};
    if(path==='/cart/add/v2'){assert.equal(body.requestDTOs.length,1);const p=body.requestDTOs[0];items.push({sku:String(p.productId),itemNumber:p.lineCodeItemNumber.itemNumber,quantity:p.quantity,id:String(next++)});return{error:false,totalItemsAddedToCart:p.quantity};}
    throw Error('unexpected '+path);
   }
  }};
 });
 const service=new OreillyService({workers,stores});for(const quantity of [5,17]){const r=await service.lookup({...input,quantity});assert.deepEqual(r.errors,[]);assert.equal(r.dataComplete,true);assert.equal(r.inventory.length,27);assert.equal(r.inventory.filter(i=>i.canFulfillNow).length,12);assert.ok(r.inventory.every(i=>i.requestedQuantity===quantity&&i.quantityVerified));assert.ok(carts.every(count=>count()===0));}
});

test('neighbor mode uses one response per part while retaining every catalog and store price',async()=>{
 const f=fixture(),original=f.workers[0].transport.json;
 f.workers[0].transport.json=async(path,body)=>{if(path!=='/stores/check-other-stores')return original(path,body);f.calls.push({path,body});const rows=f.stores.map(s=>({storeData:{...s},pickupAvailability:{availPickup:true,inStoreNow:s.id==='1'}}));return{selectedStore:rows[0],searchedStores:rows.slice(1)};};
 const result=await lookup(input,{...f,singleUnitMode:'neighbor-stores'});assert.equal(result.dataComplete,true);assert.equal(result.catalogs.length,9);assert.equal(result.inventory.length,9);assert.equal(result.inventory.filter(r=>r.canFulfillNow).length,1);assert.ok(result.inventory.every(r=>r.price===20));assert.equal(f.calls.filter(c=>c.path==='/stores/check-other-stores').length,1);
});
test('stores absent from the neighbor radius receive explicit availability checks',async()=>{
 const f=fixture(),original=f.workers[0].transport.json;
 f.workers[0].transport.json=async(path,body)=>{if(path!=='/stores/check-other-stores')return original(path,body);f.calls.push({path,body});return{selectedStore:{storeData:{...f.stores[0]},pickupAvailability:{availPickup:true,inStoreNow:true}},searchedStores:[]};};
 const result=await lookup(input,{...f,singleUnitMode:'neighbor-stores'});assert.equal(result.dataComplete,true);assert.equal(result.inventory.length,9);assert.equal(f.calls.filter(c=>c.path==='/stores/check-other-stores').length,9);
});
test('neighbor parser rejects duplicate identities, changed location and unknown availability; only quantity one is supported',()=>{
 const {parseSingleUnitStores}=require('../lib/retailers/oreilly/neighbor-availability.cjs');const stores=[{id:'1',latitude:35,longitude:-80},{id:'2',latitude:36,longitude:-81}];const entry=id=>({storeData:{...stores.find(s=>s.id===id)},pickupAvailability:{availPickup:true,inStoreNow:true}});const data={selectedStore:entry('1'),searchedStores:[entry('2')]},options={part,anchorId:'1',stores,requestedQuantity:1};assert.equal(parseSingleUnitStores(data,options).length,2);
 assert.throws(()=>parseSingleUnitStores(data,{...options,requestedQuantity:17}),/QUANTITY_UNVERIFIED/);
 assert.throws(()=>parseSingleUnitStores({...data,searchedStores:[entry('1')]},options),/STORE_INVALID/);
 assert.throws(()=>parseSingleUnitStores(data,{...options,anchorId:'2'}),/STORE_MISMATCH/);
 const wrong=structuredClone(data);wrong.searchedStores[0].storeData.latitude=0;assert.throws(()=>parseSingleUnitStores(wrong,options),/STORE_MISMATCH/);
 const unknown=structuredClone(data);delete unknown.searchedStores[0].pickupAvailability.inStoreNow;assert.throws(()=>parseSingleUnitStores(unknown,options),/AVAILABILITY_UNKNOWN/);
});

test('neighbor mode retains catalog-union parts and obtains missing store-specific prices',async()=>{
 const f=fixture();f.stores=f.stores.slice(0,2);f.workers=f.workers.slice(0,2);
 for(const[index,w]of f.workers.entries()){
  const json=w.transport.json,request=w.transport.request;
  w.transport.json=async(path,body)=>{
   if(path==='/stores/check-other-stores'){f.calls.push({path,body});const rows=f.stores.map(s=>({storeData:{...s},pickupAvailability:{availPickup:true,inStoreNow:true}}));return{selectedStore:rows[index],searchedStores:rows.filter((_,i)=>i!==index)};}
   if(path==='/product/pricing-availability/v2'){f.calls.push({path,body});return{pricingMap:Object.fromEntries(body.pricingLineCodeItemNumbers.map(p=>[p.lineCode+'-'+p.itemNumber,{storeId:w.storeId,price:25,currency:'USD'}]))};}
   return json(path,body);
  };
  w.transport.request=async path=>{const r=await request(path);if(index===1&&path.startsWith('/search'))return{...r,text:r.text.replace(/PART1/g,'PART2').replace('broadleafProductId = 123','broadleafProductId = 124').replace('/detail/part1','/detail/part2')};if(path.includes('part2'))return{...r,text:r.text.replace(/PART1/g,'PART2')};return r;};
 }
 const r=await lookup(input,{...f,singleUnitMode:'neighbor-stores'});assert.equal(r.dataComplete,true);assert.equal(r.parts.length,2);assert.equal(r.inventory.length,4);assert.deepEqual(r.inventory.map(row=>row.price).sort(),[20,20,25,25]);assert.equal(f.calls.filter(c=>c.path==='/stores/check-other-stores').length,2);assert.equal(f.calls.filter(c=>c.path==='/product/pricing-availability/v2').length,2);
});

function parallelCatalogFixture({wrongStore=false,changedSession=false,closeFailure=false}={}){
 const f=fixture(),w=f.workers[0];f.workers=[w];w.storeIds=f.stores.map(s=>s.id);w.currentStoreId='1';
 const request=w.transport.request,json=w.transport.json;f.scopedReads=[];f.readerClosed=false;f.storeWrites=0;
 w.transport.request=async(path,body)=>{
  if(path==='/stores/set-store'){f.storeWrites++;return {text:''};}
  if(path==='/cart')return {text:'<script>window._ost = '+JSON.stringify({selectedStore:{id:changedSession?'2':'1'},selectedVehicle:{vehicleId:'v1'},cart:{itemCount:0},user:{isLoggedIn:false,isAccountUser:false}})+'</script>'};
  return request(path,body);
 };
 w.transport.json=async(path,body)=>{
  if(path==='/stores/check-other-stores'){f.calls.push({path,body});const rows=f.stores.map(s=>({storeData:{...s},pickupAvailability:{availPickup:true,inStoreNow:true}}));return {selectedStore:rows[0],searchedStores:rows.slice(1)};}
  return json(path,body);
 };
 f.catalogReaderFactory=async({catalogUrl})=>{
  assert.match(catalogUrl,/\/search\?q=alternator$/);
  return {request:async(id,path)=>{f.scopedReads.push(id);return {url:new URL(path,'https://www.oreillyauto.com').href,text:catalog(wrongStore&&id==='2'?'1':id)};},close:async()=>{f.readerClosed=true;if(closeFailure)throw Object.assign(Error('cleanup'),{code:'OREILLY_CATALOG_LOCATION_CHANGED'});}};
 };
 f.catalogReadMode='parallel';f.singleUnitMode='neighbor-stores';return f;
}
test('parallel catalogs preserve all nine store identities without serial store changes',async()=>{
 const f=parallelCatalogFixture(),r=await lookup(input,f);assert.equal(r.dataComplete,true);assert.equal(r.catalogs.length,9);assert.equal(r.inventory.length,9);assert.equal(f.scopedReads.length,8);assert.equal(f.storeWrites,0);assert.equal(f.readerClosed,true);assert.equal(f.workers[0].currentStoreId,'1');
});
test('parallel catalog store mismatch fails closed and preserves the original failure through cleanup',async()=>{
 const f=parallelCatalogFixture({wrongStore:true,closeFailure:true}),r=await lookup(input,f);assert.equal(r.dataComplete,false);assert.ok(r.errors.some(e=>e.code==='OREILLY_STORE_MISMATCH'));assert.ok(r.errors.some(e=>e.code==='OREILLY_CATALOG_LOCATION_CHANGED'));assert.equal(f.readerClosed,true);assert.equal(f.workers[0].currentStoreId,null);assert.equal(f.calls.filter(c=>c.path==='/stores/check-other-stores').length,0);
});
test('parallel catalogs reject a changed selected store before any inventory reads',async()=>{
 const f=parallelCatalogFixture({changedSession:true}),r=await lookup(input,f);assert.equal(r.dataComplete,false);assert.ok(r.errors.some(e=>e.code==='OREILLY_CATALOG_SESSION_CHANGED'));assert.equal(f.workers[0].currentStoreId,null);assert.equal(f.calls.filter(c=>c.path==='/stores/check-other-stores').length,0);
});
