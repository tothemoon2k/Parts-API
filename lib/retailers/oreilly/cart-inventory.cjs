const JSON5=require('json5');
const {createShoppingCart}=require('./shopping-cart.cjs');
const {stateFromHtml,identity}=require('./source.cjs');
function fail(code){throw Object.assign(Error(code),{code});}
const preparedCarts=new WeakMap();
// Same-lookup read-only preparation may overlap catalog reads. Tickets are
// single-use and bound to a transport and vehicle, never cached across lookups.
async function prepareCartInventory({transport,vehicleId}){
 const initial=inspectCart((await transport.request('/cart')).text);
 if(initial.items.length||initial.itemCount)fail('OREILLY_CART_NOT_EMPTY');
 if(initial.vehicleId!==vehicleId)fail('OREILLY_VEHICLE_MISMATCH');
 const ticket=Object.freeze({});preparedCarts.set(ticket,{transport,vehicleId,initial});return ticket;
}
function parseCartItems($){
 const items=$('article.js-cart-item').toArray().map(el=>{
  const e=$(el),sku=e.attr('data-id'),orderItemId=e.find('input[name="orderItemId"]').val();
  if(!/^\d+$/.test(sku||'')||!/^\d+$/.test(orderItemId||''))fail('OREILLY_CART_ID_INVALID');
  if(e.attr('data-itemid')!==orderItemId||e.find('input[name="productId"]').first().val()!==sku)fail('OREILLY_CART_ID_MISMATCH');
  const part={sku,lineCode:e.attr('data-itemlinecode'),itemNumber:e.attr('data-itemnumber')};
  const quantity=Number(e.find('input[name="preUpdateQuantity"]').val());
  if(!Number.isSafeInteger(quantity)||quantity<1||Number(e.find('input[name="quantity"]').val())!==quantity)fail('OREILLY_CART_QUANTITY_INVALID');
  const source=e.find('script').toArray().map(s=>$(s).text()).join('\n');
  const field=name=>{const m=source.match(new RegExp('window\\._'+sku+'_'+name+'\\s*=\\s*([^;]+);'));if(!m)return null;try{return JSON5.parse(m[1]);}catch{return null;}};
  const availPickup=field('availPickup'),inStoreNow=field('inStoreNow'),pickupTime=field('pickupTime'),phoneNumber=field('phoneNumber');
  return {...part,key:identity(part),orderItemId,quantity,availPickup,inStoreNow,pickupTime,phoneNumber,pickupChosen:e.hasClass('is-pickup')};
 });
 if(new Set(items.map(i=>i.key)).size!==items.length||new Set(items.map(i=>i.orderItemId)).size!==items.length)fail('OREILLY_CART_DUPLICATE_ITEM');
 return items;
}
function inspectCart(html){
 const {$,state}=stateFromHtml(html);
 if(state.user?.isLoggedIn!==false||state.user?.isAccountUser!==false)fail('OREILLY_GUEST_SESSION_REQUIRED');
 const items=parseCartItems($);
 if(!Number.isSafeInteger(state.cart?.itemCount)||state.cart.itemCount!==items.reduce((n,i)=>n+i.quantity,0))fail('OREILLY_CART_COUNT_MISMATCH');
 return {storeId:String(state.selectedStore.id),vehicleId:state.selectedVehicle?.vehicleId,itemCount:state.cart.itemCount,items};
}
function validateCart(snapshot,{parts,storeId,vehicleId,requestedQuantity,observedAt=new Date().toISOString()}){
 if(!Number.isSafeInteger(requestedQuantity)||requestedQuantity<1)fail('OREILLY_QUANTITY_INVALID');
 if(snapshot.storeId!==String(storeId))fail('OREILLY_STORE_MISMATCH');
 if(snapshot.vehicleId!==vehicleId)fail('OREILLY_VEHICLE_MISMATCH');
 return cartInventoryRows(snapshot.items,{parts,storeId,requestedQuantity,observedAt});
}
function cartInventoryRows(items,{parts,storeId,requestedQuantity,observedAt=new Date().toISOString()}){
 if(!Number.isSafeInteger(requestedQuantity)||requestedQuantity<1)fail('OREILLY_QUANTITY_INVALID');
 if(new Set(parts.map(p=>p.key)).size!==parts.length)fail('OREILLY_CART_DUPLICATE_ITEM');
 if(items.length!==parts.length)fail('OREILLY_CART_PARTS_INCOMPLETE');
 return parts.map(part=>{
  const item=items.find(i=>i.key===part.key&&i.sku===part.sku);
  if(!item)fail('OREILLY_CART_PART_MISMATCH');
  if(item.quantity!==requestedQuantity)fail('OREILLY_CART_QUANTITY_MISMATCH');
  if(typeof item.availPickup!=='boolean'||typeof item.inStoreNow!=='boolean'||(item.inStoreNow&&!item.availPickup))fail('OREILLY_CART_AVAILABILITY_INVALID');
  if(!item.pickupChosen)fail('OREILLY_CART_FULFILLMENT_MISMATCH');
  return {retailer:'oreilly',key:part.key,sku:part.sku,partNumber:part.itemNumber,lineCode:part.lineCode,storeId:String(storeId),
   requestedQuantity,requestedQuantityUnit:'retailer_sale_unit',canFulfillNow:item.inStoreNow,quantityVerified:true,
   reportedInStoreNow:item.inStoreNow,pickupAvailable:item.availPickup,pickupTime:item.pickupTime,
   quantity:null,quantitySource:null,fulfillmentSource:'retailer_cart_quantity_validation',observedAt};
 });
}
// Only an empty, unauthenticated, dedicated guest cart is used. No checkout,
// payment, order submission or inferred numeric stock count is involved.
// Mutations and store switches within a cookie jar are strictly sequential.
async function withCartInventory({transport,parts,requestedQuantity,vehicleId,storeIds,onStore,onUnusable=()=>{},setupMode='individual',storeReader=null,stores=[],readConcurrency=2,preparedCart=null}){
 if(!Number.isSafeInteger(requestedQuantity)||requestedQuantity<1)fail('OREILLY_QUANTITY_INVALID');
 if(new Set(parts.map(p=>p.key)).size!==parts.length)fail('OREILLY_CART_DUPLICATE_ITEM');
 if(!parts.length)return;
 if(!['individual','shopping-list'].includes(setupMode))fail('OREILLY_CART_SETUP_INVALID');
 const shopping=setupMode==='shopping-list'&&parts.length>1?createShoppingCart({transport,parts,requestedQuantity}):null;
 const read=async()=>inspectCart((await transport.request('/cart')).text);
 let prepared;
 if(preparedCart){
  prepared=preparedCarts.get(preparedCart);
  if(!storeReader||!prepared||prepared.transport!==transport||prepared.vehicleId!==vehicleId)fail('OREILLY_CART_PREPARATION_INVALID');
  preparedCarts.delete(preparedCart);
 }
 // Independent, read-only preconditions run together; drain both before any
 // mutation or before releasing the vehicle lock on an error.
 const initialReads=await Promise.allSettled([prepared?prepared.initial:read(),shopping?.prepare()]);
 const failed=initialReads.find(r=>r.status==='rejected');if(failed)throw failed.reason;
 const initial=initialReads[0].value;if(initial.items.length||initial.itemCount)fail('OREILLY_CART_NOT_EMPTY');
 if(initial.vehicleId!==vehicleId)fail('OREILLY_VEHICLE_MISMATCH');
 const owned=new Set(parts.map(p=>p.key));let mutationAttempted=false,mutationInFlight=false,primaryError,cleanupSnapshot=null,fragmentRetries=0;
 try{
  mutationAttempted=true;mutationInFlight=true;
  // The live v2 endpoint echoes every DTO but only adds the first one. Submit
  // one SKU per mutation, then verify the actual cart contents on every read.
  if(shopping)await shopping.populate();else for(const part of parts){
   const added=await transport.json('/cart/add/v2',{requestDTOs:[{quantity:requestedQuantity,productId:Number(part.sku),lineCodeItemNumber:{lineCode:part.lineCode,itemNumber:part.itemNumber},itemAttributes:{FULFILLMENT_TYPE:'PHYSICAL_PICKUP'}}]});
   if(added.error!==false||added.totalItemsAddedToCart!==requestedQuantity)fail('OREILLY_CART_ADD_INCOMPLETE');
  }
  mutationInFlight=false;
  if(storeReader){
   const {validateCartFragment}=require('./cart-fragment.cjs');
   if(!Number.isSafeInteger(readConcurrency)||readConcurrency<1||readConcurrency>2)fail('OREILLY_READ_CONCURRENCY_INVALID');
   const first=await read(),ids=storeIds.map(String);cleanupSnapshot=first;
   if(!ids.includes(first.storeId))fail('OREILLY_STORE_MISMATCH');
   const firstRows=validateCart(first,{parts,storeId:first.storeId,vehicleId,requestedQuantity});
   const beforeIds=new Map(first.items.map(i=>[i.key,i.orderItemId]));
   let next=0;const outcomes=[];
   const attempt=async(id,retry=false)=>{
    try{
     const store=stores.find(s=>String(s.id)===id);if(!store)fail('OREILLY_STORE_UNVERIFIED');
     const rows=id===first.storeId&&!retry?firstRows:validateCartFragment((await storeReader.request(id,'/cart/cartMainProducts')).text,{parts,store,requestedQuantity});
     await onStore(id,rows,storeReader);return {id};
    }catch(error){return {id,error};}
   };
   await Promise.all(Array.from({length:Math.min(readConcurrency,ids.length)},async()=>{while(next<ids.length){const i=next++;outcomes[i]=await attempt(ids[i]);}}));
   // Only a known server error on a read may retry, once, after this cart's
   // first pass has drained. Never retry denials or quantity/store mismatches.
   for(let i=0;i<outcomes.length;i++)if(outcomes[i].error?.code==='OREILLY_HTTP_500'){fragmentRetries++;outcomes[i]=await attempt(outcomes[i].id,true);}
   const failed=outcomes.find(r=>r.error);if(failed){cleanupSnapshot=null;throw failed.error;}
   // Recheck the real guest cart and vehicle after parallel reads. This catches
   // session drift, missing/clamped lines and unexpected order replacement.
   cleanupSnapshot=null;const after=await read();cleanupSnapshot=after;
   try{if(!ids.includes(after.storeId))fail('OREILLY_STORE_MISMATCH');validateCart(after,{parts,storeId:after.storeId,vehicleId,requestedQuantity});if(after.items.some(i=>beforeIds.get(i.key)!==i.orderItemId))fail('OREILLY_CART_CHANGED_DURING_READ');}catch(e){onUnusable();throw e;}
  }else{
  let currentStoreId=initial.storeId;
  // Start with the already selected store; all requested stores still receive
  // their own fresh, store-verified cart read.
  const ids=storeIds.map(String),pivot=ids.indexOf(currentStoreId);
  const ordered=pivot<0?ids:[...ids.slice(pivot),...ids.slice(0,pivot)];
  for(const storeId of ordered){
   if(currentStoreId!==String(storeId))await transport.request('/stores/set-store',{storeId:Number(storeId)});
   const snapshot=await read();
   cleanupSnapshot=snapshot;
   currentStoreId=snapshot.storeId;
   const inventory=validateCart(snapshot,{parts,storeId,vehicleId,requestedQuantity});
   await onStore(String(storeId),inventory);
  }
  }
 }catch(e){primaryError=e;
  // An interrupted mutation can finish upstream after our cleanup read.
  // Discover/clean owned items, but require later reconciliation before reuse.
  if(mutationInFlight&&['OREILLY_TRANSPORT_TIMEOUT','OREILLY_BROWSER_CONTEXT_LOST','OREILLY_TRANSPORT_FAILED'].includes(e.code))onUnusable();
 }
 finally{
  if(mutationAttempted){
   try{
    // No cart mutations follow the final inventory read while this function
    // owns the isolated session. Reuse that checked snapshot; ambiguous add
    // failures still require a fresh read to discover any created items.
    // onStore may read pricing but must not mutate the cart.
    const snapshot=cleanupSnapshot||await read();
    // Never delete an unrelated item even if session isolation failed.
    if(snapshot.items.some(item=>!owned.has(item.key)))fail('OREILLY_CART_FOREIGN_ITEM');
    // The retailer's clear-cart action returns the redirected, full cart page.
    // Use it only after verifying that this dedicated guest cart contains
    // exclusively the items this invocation created. Validate the response
    // itself rather than paying for a second, redundant full-cart read.
    const empty=snapshot.items.length?inspectCart((await transport.request('/cart/empty')).text):snapshot;
    if(empty.itemCount||empty.items.length)fail('OREILLY_CART_CLEANUP_FAILED');
   }catch(e){onUnusable();const cleanup=Object.assign(Error('OREILLY_CART_CLEANUP_FAILED'),{code:'OREILLY_CART_CLEANUP_FAILED',cause:e});if(primaryError)cleanup.lookupError=primaryError.lookupError||primaryError.code||primaryError.message;primaryError=cleanup;}
   try{await shopping?.cleanup();}catch(e){onUnusable();const cleanup=Object.assign(Error('OREILLY_SHOPPING_LIST_CLEANUP_FAILED'),{code:'OREILLY_SHOPPING_LIST_CLEANUP_FAILED',cause:e});if(primaryError)cleanup.lookupError=primaryError.lookupError||primaryError.code||primaryError.message;primaryError=cleanup;}
  }
 }
 if(primaryError)throw primaryError;
 return {fragmentRetries};
}
module.exports={inspectCart,validateCart,withCartInventory,prepareCartInventory,parseCartItems,cartInventoryRows};
