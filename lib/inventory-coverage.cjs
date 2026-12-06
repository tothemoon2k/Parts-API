function assessInventory({skus,stores,rows}){
  const expected=new Set(skus.flatMap(sku=>stores.map(s=>`${sku}:${s.id}`))),known=new Map(),errors=[];
  for(const row of rows){
    const key=`${row.sku}:${row.storeNumber}`;
    if(!expected.has(key)){errors.push({code:'UNEXPECTED_INVENTORY_CELL',key});continue;}
    if(row.status!=='observed'||!Number.isInteger(row.quantity)||row.quantity<0||!Number.isFinite(row.price)||row.price<0){errors.push({code:'INVALID_INVENTORY_CELL',key});continue;}
    if(known.has(key)){errors.push({code:'DUPLICATE_INVENTORY_CELL',key});continue;}
    known.set(key,row);
  }
  const missing=skus.flatMap(sku=>stores.filter(s=>!known.has(`${sku}:${s.id}`)).map(s=>({sku,storeNumber:s.id})));
  return {complete:missing.length===0&&errors.length===0,expectedCells:expected.size,observedCells:known.size,missingCells:missing,errors};
}
module.exports={assessInventory};
