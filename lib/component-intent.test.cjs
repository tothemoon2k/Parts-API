const test=require('node:test'),assert=require('node:assert/strict');
const {parseComponentIntent,assessRequirements}=require('./component-intent.cjs');
const {resolveCategory}=require('./components.cjs');
const {lookup}=require('./lookup-core.cjs');
const vin='A'.repeat(17);
const vehicle={base:{year:2003,makeId:1,modelId:2,vehicleTypeId:5},questionIds:{engineBaseId:3}};
const endpoint=(route,params)=>'https://external-api.autozone.com'+route+'?'+new URLSearchParams(params);
const json=data=>({ok:true,status:200,text:async()=>JSON.stringify(data)});
test('repair phrases map to retail categories while preserving positions and amounts',()=>{
 const front=parseComponentIntent('Front brake pads')[0];assert.equal(front.category.id,'azpg4204');assert.equal(front.constraints.axle,'front');
 assert.equal(parseComponentIntent('Fuel Pump Replacement')[0].category.id,'azpg1436');
 assert.equal(parseComponentIntent('starter motor')[0].category.id,'4152');
 assert.equal(parseComponentIntent('oxygen sensor upstream')[0].constraints.flow,'upstream');
 assert.equal(parseComponentIntent('12V car battery')[0].constraints.voltage,12);
 assert.deepEqual(parseComponentIntent('spark plugs (set of 6)')[0].requestedAmounts,[{value:6,unit:'piece'}]);
 assert.deepEqual(parseComponentIntent('wiper blades pair')[0].requestedAmounts,[{value:2,unit:'piece'}]);
 const bundle=parseComponentIntent('engine oil (5 quarts) and oil filter');assert.equal(bundle.length,2);assert.equal(bundle[0].category.id,'12138');assert.deepEqual(bundle[0].requestedAmounts,[{value:5,unit:'quart'}]);assert.equal(bundle[1].category.id,'azpg1622');
 assert.deepEqual(parseComponentIntent('water pump and thermostat').map(i=>i.category.id),['azpg1446','azpg2210']);
});
test('nearby component words do not silently become another part',()=>{
 assert.notEqual(parseComponentIntent('cabin air filter')[0].category.id,parseComponentIntent('engine air filter')[0].category.id);
 assert.equal(parseComponentIntent('fuel pump relay')[0].category,null);
 assert.throws(()=>parseComponentIntent('front rear brake pads'),{code:'COMPONENT_AMBIGUOUS'});
});
test('explicit opposite positions are excluded and unknown positions remain qualified',()=>{
 const intent=parseComponentIntent('front brake pads')[0];
 assert.equal(assessRequirements(intent,{location:'Rear'}).status,'excluded');
 assert.equal(assessRequirements(intent,{location:'Front Left'}).status,'matches');
 assert.equal(assessRequirements(intent,{}).status,'conditional');
 const sensor=parseComponentIntent('oxygen sensor upstream')[0];assert.equal(assessRequirements(sensor,{location:'Downstream'}).status,'excluded');
 const battery=parseComponentIntent('12V battery')[0];assert.equal(assessRequirements(battery,{productAttributes:{Voltage:'16 V'}}).status,'excluded');
});
test('full-search discovery sends the website POST schema and chooses the category, not its first hit',async()=>{
 const intent=parseComponentIntent('control arm')[0];let calls=0;
 const category=await resolveCategory(intent,{endpoint,vehicle,request:async(url,label,options)=>{
  calls++;assert.ok(url.includes('/products/search'));assert.equal(options.method,'POST');const body=JSON.parse(options.body);assert.deepEqual(body.baseVehicle,vehicle.base);assert.deepEqual(body.vehicleQuestions,vehicle.questionIds);
  return {searchResults:{skuRecords:[{partGroupId:'wrong',partGroupName:'Control Arm Bushing'},{partGroupId:'right',partGroupName:'Control Arm',taxonomyPath:'/suspension/control-arm'}]}};
 }});assert.equal(category.id,'right');assert.equal(calls,1);
});
test('valid category redirects resolve through page metadata; unrelated redirects cannot substitute',async()=>{
 const intent={id:'component-1',searchTerm:'radiator'};let calls=0;
 const result=await resolveCategory(intent,{endpoint,vehicle,request:async(url)=>{calls++;return url.includes('/products/search')?{redirectUrl:'/cooling/radiator'}:{acesPageTypeResult:{pageType:'ProductShelf',catalogId:'R',catalogName:'Radiator'}};}});
 assert.equal(result.id,'R');assert.equal(calls,2);
 await assert.rejects(resolveCategory(intent,{endpoint,vehicle,request:async()=>({redirectUrl:'https://example.com/other'})}),{code:'COMPONENT_AMBIGUOUS'});
 await assert.rejects(resolveCategory(intent,{endpoint,vehicle,request:async url=>url.includes('/products/search')?{redirectUrl:'/cooling/hose'}:{acesPageTypeResult:{pageType:'ProductShelf',catalogId:'H',catalogName:'Radiator Hose'}}}),{code:'COMPONENT_AMBIGUOUS'});
});
test('front-pad lookup excludes rear stock and passes the exact variant to part details',async()=>{
 const records=[{itemId:'front',uniqueId:'v1',positionId:'22',location:'Front',partGroupId:'azpg4204',brandId:'B',partNumber:'F',productDetailsPageUrl:'/p/front'}, {itemId:'rear',uniqueId:'v2',positionId:'30',location:'Rear',partNumber:'R',productDetailsPageUrl:'/p/rear'}];let inventoryCalls=0;
 const r=await lookup({vin,component:'front brake pads'},{concurrency:18,fetchImpl:async url=>{
  const u=new URL(url);
  if(u.pathname.endsWith('search-by-vin-or-license-plate'))return json([{vin,acesVehicleAttributes:{...vehicle.base}}]);
  if(u.pathname.endsWith('product-shelves'))return json({productShelfResults:{totalNumberOfRecords:2,skuRecords:records}});
  assert.equal(u.searchParams.get('positionId'),'22');assert.equal(u.searchParams.get('uniqueId'),'v1');assert.equal(u.searchParams.get('brandId'),'B');assert.equal(u.searchParams.get('partGroupId'),'azpg4204');return json({pdpResults:{products:[records[0]]}});
 },inventoryProvider:async({skus,stores})=>{inventoryCalls++;assert.deepEqual(skus,['front']);return {complete:true,rows:stores.map(s=>({sku:'front',storeNumber:s.id,status:'observed',quantity:1,price:10})),errors:[]}}});
 assert.equal(r.dataComplete,true);assert.equal(r.parts.length,1);assert.equal(r.parts[0].requestMatches[0].status,'matches');assert.equal(r.catalog.excludedStoreRecords,18);assert.equal(inventoryCalls,1);
});
test('a two-component request resolves the VIN once and uses one combined inventory operation',async()=>{
 let vins=0,inventoryCalls=0;const r=await lookup({vin,component:'water pump and thermostat'},{concurrency:18,fetchImpl:async url=>{
  const u=new URL(url);if(u.pathname.endsWith('search-by-vin-or-license-plate')){vins++;return json([{vin,acesVehicleAttributes:vehicle.base}]);}
  const group=u.searchParams.get('partGroupId');const item={itemId:group,partGroupId:group,partNumber:group,itemDescription:group==='azpg2210'?'Thermostat Assembly':'Water Pump',productDetailsPageUrl:'/p/'+group};
  return json(u.pathname.endsWith('product-shelves')?{productShelfResults:{totalNumberOfRecords:1,skuRecords:[item]}}:{pdpResults:{products:[item]}});
 },inventoryProvider:async({skus,stores})=>{inventoryCalls++;return {complete:true,rows:stores.flatMap(s=>skus.map(sku=>({sku,storeNumber:s.id,status:'observed',quantity:1,price:10}))),errors:[]}}});
 assert.equal(r.dataComplete,true);assert.equal(vins,1);assert.equal(inventoryCalls,1);assert.equal(r.catalog.stores.length,36);assert.equal(r.inventory.length,36);assert.equal(r.componentQuery.length,2);
});
test('an explicit empty catalog at every store is a complete empty result and sends no stock request',async()=>{
 let catalogs=0;const r=await lookup({vin,component:'brake pads'},{fetchImpl:async url=>{
  if(new URL(url).pathname.endsWith('search-by-vin-or-license-plate'))return json([{vin,acesVehicleAttributes:vehicle.base}]);
  catalogs++;return json({productShelfResults:{totalNumberOfRecords:0,skuRecords:[]}});
 },inventoryProvider:()=>{throw Error('Must not request an empty SKU URL')}});
 assert.equal(catalogs,18);assert.equal(r.dataComplete,true);assert.deepEqual(r.inventory,[]);assert.deepEqual(r.parts,[]);
});
test('voltage requirements use both catalog attribute objects and the detail API attribute array',()=>{
 const intent=parseComponentIntent('12V car battery')[0];
 assert.equal(assessRequirements(intent,{}, {productAttributes:[{name:'Voltage',value:'12 VDC'}]}).status,'matches');
 assert.equal(assessRequirements(intent,{}, {productAttributes:[{name:'Voltage',value:'16 VDC'}]}).status,'excluded');
});
test('assembly requests exclude bare struts and thermostat-free housings using actual detail attribute shape',()=>{
 const strut=parseComponentIntent('front strut assembly')[0];
 assert.equal(assessRequirements(strut,{location:'Front',itemDescription:'Suspension Strut'},{productAttributes:[{name:'Coil Spring Included',value:'No'}]}).status,'excluded');
 assert.equal(assessRequirements(strut,{location:'Front',itemDescription:'Suspension Strut'},{productAttributes:[{name:'Coil Spring Included',value:'Yes'}]}).status,'matches');
 const thermostat=parseComponentIntent('thermostat')[0];
 assert.equal(assessRequirements(thermostat,{itemDescription:'Thermostat Housing'},{productAttributes:[{name:'Thermostat Included',value:'No'}]}).status,'excluded');
 assert.equal(assessRequirements(thermostat,{itemDescription:'Thermostat Housing'},{productAttributes:[{name:'Thermostat Included',value:'Yes'}]}).status,'matches');
});
