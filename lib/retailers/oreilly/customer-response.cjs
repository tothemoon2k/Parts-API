const {assessCoverage}=require('./source.cjs');
function customerResponse(result,{requestId,input=result.input}={}){
 const partsByKey=new Map(result.parts.map(p=>[p.key,p])),detailsByKey=new Map(result.details.map(d=>[d.key,d])),stores=new Map(result.stores.map(s=>[String(s.id),s]));
 const parts=result.inventory.filter(r=>(input.quantity===1||r.fulfillmentSource==='retailer_cart_quantity_validation')&&r.canFulfillNow===true&&r.quantityVerified===true&&r.requestedQuantity===input.quantity).flatMap(row=>{
  const part=partsByKey.get(row.key),detail=detailsByKey.get(row.key),store=stores.get(row.storeId);
  if(!part||!detail||!store)return [];
  return [{retailer:'oreilly',sku:part.sku,partNumber:part.itemNumber,lineCode:part.lineCode,name:detail.name,brand:detail.brand??null,manufacturer:detail.manufacturer,
   productUrl:part.productUrl,description:detail.description,images:detail.images,specifications:detail.specifications,documents:detail.documents,
   fitment:{status:detail.universal?'universal':'conditional',retailerVehicleMatch:detail.universal?null:true,notes:detail.fitment},store,
   quantity:null,quantitySource:null,requestedQuantity:row.requestedQuantity,requestedQuantityUnit:row.requestedQuantityUnit,
   saleUnit:detail.saleUnit??null,warranty:detail.warranty??null,canFulfillNow:true,fulfillmentSource:row.fulfillmentSource,pickupAvailable:row.pickupAvailable,pickupTime:row.pickupTime,
   price:row.price,currency:row.currency,coreCharge:row.coreCharge,taxIncluded:false,observedAt:row.observedAt}];
 });
 parts.sort((a,b)=>a.price-b.price||a.sku.localeCompare(b.sku)||a.store.id.localeCompare(b.store.id));
 const coverage=assessCoverage({storeIds:result.stores.map(s=>s.id),catalogs:result.catalogs||[],parts:result.parts,availability:result.inventory,details:result.details,requestedQuantity:input.quantity});
 const dataComplete=result.dataComplete===true&&coverage.dataComplete&&!result.errors.length;
 const errors=[...result.errors,...coverage.errors].filter((e,i,all)=>all.findIndex(x=>x.code===e.code)===i);
 const v=result.vehicle;
 return {requestId,input,vehicle:v?{year:Number(v.yearId),make:v.makeName,model:v.modelName,trim:v.submodelName,engine:v.engineName}:null,
  location:{city:'Charlotte',state:'NC',country:'US'},dataComplete,fitmentComplete:result.fitmentComplete,
  coverage:{retailer:'oreilly',scope:'Charlotte city directory stores only',...coverage},count:parts.length,sort:'price_ascending',lookupTimeMs:result.timing.totalMs,parts,errors};
}
module.exports={customerResponse};
