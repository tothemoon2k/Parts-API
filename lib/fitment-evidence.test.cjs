const test=require('node:test'),assert=require('node:assert/strict');
const {catalogKey,selectProductDetails,fitmentEvidence}=require('./fitment-evidence.cjs');
test('retains equipment restrictions in Informational notes, raw position and per-car quantity',()=>{
 const item={itemId:'A',positionId:'22',location:'Front',perCarQuantity:2,vehicleFitment:{vehicleFit:'FITS'},displayNotesTypes:{Informational:['Rotor only','With 354 mm rotors']}};
 const alternate={...item,displayNotesTypes:{Fitment:['With towing package'],Informational:['With 354 mm rotors']}};
 const detail={itemId:'A',positionId:'22',vehicleFit:'FITS',displayNotesTypes:{Installation:['Use new hardware']},displayNotes:'Confirm installed rotor size'};
 const result=fitmentEvidence(item,[{storeNumber:'1',record:item},{storeNumber:'2',record:alternate},{storeNumber:'3',record:item}],detail);
 assert.deepEqual(result.qualifiers,['Rotor only','With 354 mm rotors','With towing package','Use new hardware','Confirm installed rotor size']);
 assert.equal(result.location,'Front');assert.equal(result.positionId,'22');assert.equal(result.perCarQuantity,2);
 assert.equal(result.catalogEvidence.length,2);assert.deepEqual(result.catalogEvidence[0].storeNumbers,['1','3']);
 assert.equal(result.status,'conditional');assert.equal(result.detailEvidence.positionId,'22');
});
test('same SKU in different positions selects the correct detail regardless of response order',()=>{
 const front={itemId:7,positionId:22,location:'Front'},rear={itemId:7,positionId:30,location:'Rear'};
 assert.notEqual(catalogKey(front),catalogKey(rear));assert.equal(catalogKey(front),catalogKey({...front,positionId:'22'}));
 assert.equal(selectProductDetails(front,[rear,front]).product,front);
 assert.equal(selectProductDetails(rear,[front,rear]).product,rear);
 assert.equal(selectProductDetails(front,[rear]).error,'DETAIL_POSITION_MISMATCH');
 assert.equal(selectProductDetails(front,[front,{...front}]).error,'DETAIL_POSITION_AMBIGUOUS');
});
test('a missing position on SKU-level details is preserved as missing, not invented',()=>{
 const item={itemId:'7',positionId:'22'},detail={itemId:7};
 assert.equal(selectProductDetails(item,[detail]).product,detail);
 const evidence=fitmentEvidence(item,[{storeNumber:'1',record:item}],detail);
 assert.equal(evidence.detailEvidence.positionId,null);assert.equal(evidence.status,'conditional');
 assert.deepEqual(evidence.qualifiers,[]);assert.equal(selectProductDetails(item,[]).error,'DETAIL_NOT_FOUND');
});
test('lookup keeps cross-store restrictions and both position variants while checking stock once per SKU',async()=>{
 const {lookup}=require('./lookup-core.cjs');
 const front={itemId:'7',positionId:'22',location:'Front',partNumber:'F',productDetailsPageUrl:'/p/front/7',vehicleFitment:{vehicleFit:'FITS'},displayNotesTypes:{Informational:['With 354 mm rotors']}};
 const rear={...front,positionId:'30',location:'Rear',partNumber:'R',productDetailsPageUrl:'/p/rear/7',displayNotesTypes:{Informational:['345 mm rotors']}};
 const json=data=>({ok:true,status:200,text:async()=>JSON.stringify(data)});
 const result=await lookup({plate:'TEST',state:'NC',component:'alternator'},{concurrency:18,fetchImpl:async url=>{
  const u=new URL(url);
  if(u.pathname.endsWith('search-by-vin-or-license-plate'))return json([{acesVehicleAttributes:{year:2010,makeId:1,modelId:1,vehicleTypeId:1}}]);
  if(u.pathname.endsWith('product-shelves'))return json({productShelfResults:{totalNumberOfRecords:2,skuRecords:[u.searchParams.get('storeId')==='481'?{...front,displayNotesTypes:{Informational:['Special equipment restriction']}}:front,rear]}});
  return json({pdpResults:{products:[{...rear,marketingCopy:'Rear details'},{...front,marketingCopy:'Front details'}]}});
 },inventoryProvider:async({skus,stores})=>{
  assert.deepEqual(skus,['7']);return {complete:true,rows:stores.map(s=>({sku:'7',storeNumber:s.id,status:'observed',quantity:1,price:10})),errors:[]};
 }});
 assert.equal(result.dataComplete,true);assert.equal(result.complete,false);assert.equal(result.parts.length,2);
 assert.equal(result.parts[0].description,'Front details');assert.equal(result.parts[1].description,'Rear details');
 assert.ok(result.parts[0].fitment.qualifiers.includes('Special equipment restriction'));
 assert.equal(result.parts[0].fitment.catalogEvidence.flatMap(e=>e.storeNumbers).length,18);
});
test('same-SKU retailer variants keep their identity and select only their own details',()=>{
 const a={itemId:'1',uniqueId:'a',positionId:'22'},b={itemId:'1',uniqueId:'b',positionId:'22'};
 assert.notEqual(catalogKey(a),catalogKey(b));assert.equal(selectProductDetails(a,[b,a]).product,a);assert.equal(selectProductDetails(a,[b]).product,null);
});
