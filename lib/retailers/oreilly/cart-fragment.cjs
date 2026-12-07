const cheerio=require('cheerio');
const {parseCartItems,cartInventoryRows}=require('./cart-inventory.cjs');
function phoneIdentity(value){const digits=typeof value==='string'?value.replace(/\D/g,''):'';return /^1\d{10}$/.test(digits)?digits.slice(1):/^\d{10}$/.test(digits)?digits:null;}
// Fragment reads expose each item's actual quantity and selected-store phone,
// but no vehicle or guest-session header. The caller must first validate a
// full cart against the decoded vehicle and retain exclusive ownership until
// all fragment reads and cleanup finish. Catalog and detail fitment remain
// vehicle-verified; a fragment is only an inventory read for those exact SKUs.
function validateCartFragment(html,{parts,store,requestedQuantity}){
 if(/<title>\s*Internal Server Error\s*<\/title>/i.test(html))throw Object.assign(Error('OREILLY_HTTP_500'),{code:'OREILLY_HTTP_500'});
 const items=parseCartItems(cheerio.load(html)),phone=phoneIdentity(store?.phone);
 if(!phone||items.some(i=>phoneIdentity(i.phoneNumber)!==phone))throw Object.assign(Error('OREILLY_FRAGMENT_STORE_MISMATCH'),{code:'OREILLY_FRAGMENT_STORE_MISMATCH'});
 return cartInventoryRows(items,{parts,storeId:String(store.id),requestedQuantity}).map(r=>({...r,storeVerification:'retailer_cart_item_phone'}));
}
module.exports={phoneIdentity,validateCartFragment};
