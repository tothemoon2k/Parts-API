function money(value){
  if(typeof value==='number'&&Number.isFinite(value)&&value>=0)return value;
  if(typeof value==='string'&&/^\d+(\.\d+)?$/.test(value))return Number(value);
  return null;
}
function normalizeSelectedStore(data,{storeNumber,skus,observedAt,sourceUrl}){
  if(!Array.isArray(data))throw Error('Expected inventory JSON array');
  const expected=new Set(skus.map(String)),seen=new Set();
  const rows=data.map(item=>{
    const store=String(item.preferredStoreNumber),sku=String(item.availabilityInfoVO?.skuId);
    if(store!==String(storeNumber))throw Error(`Store context mismatch: requested ${storeNumber}, received ${store}`);
    if(!expected.has(sku)||seen.has(sku))throw Error('Unexpected or duplicate inventory SKU');
    seen.add(sku);
    const detail=item.skuPricingAndAvailability,availability=detail?.skuAvailabilityInfo;
    const quantity=item.availabilityInfoVO?.bopusQuantity,price=money(availability?.storeRetailPrice);
    const valid=Number.isInteger(quantity)&&quantity>=0&&price!==null;
    const coreCharge=money(availability?.storeCorePrice);
    return {sku,storeNumber:store,status:valid?'observed':'unknown',quantity:Number.isInteger(quantity)&&quantity>=0?quantity:null,price,
      coreCharge,upfrontPrice:price!==null&&coreCharge!==null?Math.round((price+coreCharge)*100)/100:null,
      warranty:item.warranty||detail?.warranty||null,storePickupAvailable:detail?.storePickupAvailable??null,
      quantityKind:'retailer_reported_store_pickup_quantity',observedAt,sourceUrl};
  });
  return {rows,missingSkus:[...expected].filter(sku=>!seen.has(sku))};
}
module.exports={money,normalizeSelectedStore};
