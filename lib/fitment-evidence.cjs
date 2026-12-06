const positionKey=value=>value==null?null:String(value);
const catalogKey=row=>JSON.stringify([String(row.itemId),positionKey(row.positionId),positionKey(row.uniqueId)]);

function selectProductDetails(item,products){
 let candidates=(Array.isArray(products)?products:[]).filter(p=>String(p.itemId)===String(item.itemId));
 if(item.uniqueId!=null&&candidates.some(p=>p.uniqueId!=null))candidates=candidates.filter(p=>String(p.uniqueId)===String(item.uniqueId));
 else if(item.brandId!=null&&candidates.some(p=>p.brandId!=null))candidates=candidates.filter(p=>String(p.brandId)===String(item.brandId));
 const position=positionKey(item.positionId);
 const exact=candidates.filter(p=>positionKey(p.positionId)===position);
 if(exact.length===1)return {product:exact[0],error:null};
 if(exact.length>1)return {product:null,error:'DETAIL_POSITION_AMBIGUOUS'};
 // A SKU-level response without position may provide shared product details,
 // but a different explicit position must never silently substitute for it.
 if(candidates.length===1&&candidates[0].positionId==null)return {product:candidates[0],error:null};
 return {product:null,error:candidates.length?'DETAIL_POSITION_MISMATCH':'DETAIL_NOT_FOUND'};
}

function fitmentEvidence(item,catalogRows,detail){
 const buckets=new Map(),displayNotes=new Map(),groups=new Map();
 const addNotes=row=>{
  for(const [type,raw] of Object.entries(row.displayNotesTypes||{})){
   if(!buckets.has(type))buckets.set(type,new Map());
   for(const value of Array.isArray(raw)?raw:[raw])if(value!=null)buckets.get(type).set(JSON.stringify(value),value);
  }
  if(row.displayNotes!=null)displayNotes.set(JSON.stringify(row.displayNotes),row.displayNotes);
 };
 for(const {storeNumber,record} of catalogRows){
  addNotes(record);
  const evidence={retailerStatus:record.vehicleFitment??null,positionId:record.positionId??null,uniqueId:record.uniqueId??null,brandId:record.brandId??null,location:record.location??null,perCarQuantity:record.perCarQuantity??null,notesByType:record.displayNotesTypes??{},displayNotes:record.displayNotes??null};
  const key=JSON.stringify(evidence);
  if(!groups.has(key))groups.set(key,{...evidence,storeNumbers:[]});
  groups.get(key).storeNumbers.push(String(storeNumber));
 }
 if(detail)addNotes(detail);
 const notesByType=Object.fromEntries([...buckets].map(([type,values])=>[type,[...values.values()]]));
 return {
  retailerStatus:item.vehicleFitment??null,
  positionId:item.positionId??null,location:item.location??null,perCarQuantity:item.perCarQuantity??null,
  qualifiers:[...new Set([...Object.values(notesByType).flat(),...displayNotes.values()].filter(x=>typeof x==='string'))],
  notesByType,displayNotes:[...displayNotes.values()],catalogEvidence:[...groups.values()],
  detailEvidence:detail?{retailerStatus:{vehicleFit:detail.vehicleFit??null,vehicleFitmentLabel:detail.vehicleFitment??null},positionId:detail.positionId??null,location:detail.location??null,perCarQuantity:detail.perCarQuantity??null,notesByType:detail.displayNotesTypes??{},displayNotes:detail.displayNotes??null}:null,
  status:'conditional',reason:'Retailer catalog candidate; confirm position and all applicable equipment restrictions. Plate lookup does not independently establish installed equipment.'
 };
}
module.exports={catalogKey,selectProductDetails,fitmentEvidence};
