// The native shopping-list move supports multiple SKUs. Its availability flags
// are NOT quantity-aware; only the resulting full cart is an inventory source.
function fail(code){throw Object.assign(Error(code),{code});}
function inspectList(data){
 if(data?.error!==false||!Number.isSafeInteger(data.shoppingListId)||data.shoppingListId<1)fail('OREILLY_SHOPPING_LIST_INVALID');
 const items=data.shoppingListItems||[];
 if(!Array.isArray(items))fail('OREILLY_SHOPPING_LIST_INVALID');
 const parsed=items.map(i=>{const p=i.lineCodeItemNumber;if(!p?.lineCode||!p.itemNumber||!Number.isSafeInteger(i.quantity)||i.quantity<1)fail('OREILLY_SHOPPING_LIST_INVALID');return {key:p.lineCode+'|'+p.itemNumber,pair:p,quantity:i.quantity};});
 if(new Set(parsed.map(i=>i.key)).size!==parsed.length||data.totalCount!==parsed.reduce((n,i)=>n+i.quantity,0))fail('OREILLY_SHOPPING_LIST_COUNT_MISMATCH');
 return {id:data.shoppingListId,items:parsed};
}
function createShoppingCart({transport,parts,requestedQuantity,concurrency=4}){
 let id=null,touched=false,prepared=false;const owned=new Set(parts.map(p=>p.key));
 const read=async()=>{const list=inspectList(await transport.json('/shopping-list/viewGuestShoppingList'));if(id!==null&&list.id!==id)fail('OREILLY_SHOPPING_LIST_MISMATCH');return list;};
 async function prepare(){if(prepared)return;const initial=await read();if(initial.items.length)fail('OREILLY_SHOPPING_LIST_NOT_EMPTY');id=initial.id;prepared=true;}
 return {prepare,
  async populate(){
   await prepare();touched=true;
   let next=0;const results=await Promise.allSettled(Array.from({length:Math.min(concurrency,parts.length)},async()=>{while(next<parts.length){
    const part=parts[next++],pair={lineCode:part.lineCode,itemNumber:part.itemNumber};
    const r=await transport.json('/shopping-list/addProductToShoppingList',{shoppingListId:id,lineCodeItemNumber:pair,quantity:requestedQuantity});
    if(r.shoppingListId!==id||r.addedItem?.quantity!==requestedQuantity||r.addedItem?.lineCodeItemNumber?.lineCode!==part.lineCode||r.addedItem?.lineCodeItemNumber?.itemNumber!==part.itemNumber)fail('OREILLY_SHOPPING_LIST_ADD_FAILED');
   }}));
   const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;
   // The full cart read validates every persisted SKU and requested quantity.
   // A second list read here is redundant and its stock flags are unreliable.
   const r=await transport.json('/cart/add',{shoppingListId:id,requestDTOs:parts.map(p=>({quantity:requestedQuantity,lineCodeItemNumber:{lineCode:p.lineCode,itemNumber:p.itemNumber},itemAttributes:{FULFILLMENT_TYPE:'PHYSICAL_PICKUP'}}))});
   if(r.error!==false||r.totalItemsAddedToCart!==parts.length*requestedQuantity)fail('OREILLY_CART_ADD_INCOMPLETE');
  },
  async cleanup(){
   if(!touched)return;
   const list=await read();if(list.items.some(i=>!owned.has(i.key)))fail('OREILLY_SHOPPING_LIST_FOREIGN_ITEM');
   if(list.items.length){await transport.json('/shopping-list/removeShoppingListItems',{shoppingListId:id,productsToRemove:list.items.map(i=>i.pair)});if((await read()).items.length)fail('OREILLY_SHOPPING_LIST_CLEANUP_FAILED');}
  }
 };
}
module.exports={inspectList,createShoppingCart};
