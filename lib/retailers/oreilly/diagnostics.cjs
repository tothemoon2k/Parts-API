// Never log URLs, bodies, cookies, vehicle identifiers, or query parameters.
function endpoint(path){
 if(path.startsWith('/vehicle/vin/'))return '/vehicle/vin/:vin';
 if(path.startsWith('/vehicle/plate/'))return '/vehicle/plate/:plate/:state';
 if(path.startsWith('/shop/'))return '/shop/*';
 if(path.startsWith('/detail/'))return '/detail/*';
 return new Set(['/','/cart','/header/search','/garage/add','/search','/stores/check-other-stores','/stores/set-store','/product/pricing-availability/v2','/shopping-list/getAllShoppingListsForCustomer','/shopping-list/viewGuestShoppingList']).has(path)?path:'/other';
}
function responseDiagnostic(r){return {event:'oreilly_upstream_response',endpoint:endpoint(r.path||''),status:r.status??null,denied:r.denied===true,error:r.error||null,retryAfterSeconds:/^\d{1,8}$/.test(r.retryAfter||'')?Number(r.retryAfter):null,durationMs:Math.round(r.ms||0),responseBytes:typeof r.text==='string'?Buffer.byteLength(r.text):null};}
module.exports={responseDiagnostic};
