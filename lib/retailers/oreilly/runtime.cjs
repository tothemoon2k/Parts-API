const {createTransport}=require('./transport.cjs');
const {OreillyService}=require('./lookup.cjs');
const {inspectCart}=require('./cart-inventory.cjs');
const directory=require('./charlotte-stores.json');
const {workerPlan}=require('./worker-plan.cjs');
const {inspectList}=require('./shopping-cart.cjs');
const {createRequestGate}=require('./request-gate.cjs');
const {prepareBrowserPage}=require('./browser-readiness.cjs');
const {startupGate:defaultStartupGate}=require('./startup-gate.cjs');
// Attach only to this retailer's dedicated, prepared browser pages. This runtime
// does not modify AutoZone's browser, profiles, proxy routes, or recovery budget.
class OreillyRuntime{
 constructor({browser,assignments,stores=directory.stores,concurrencyPerStore=8,detailConcurrency=4,cartSetup='individual',inventoryReadMode='serial',singleUnitMode='selected-store',catalogReadMode='serial',catalogConcurrency=3,requestConcurrency=8,initializeBrowser=false,singleDefaultContext=false,startupGate=defaultStartupGate,onResponse}={}){
  if(!['selected-store','neighbor-stores'].includes(singleUnitMode))throw Error('OREILLY_SINGLE_UNIT_MODE_INVALID');
  if(!['serial','parallel'].includes(catalogReadMode)||!Number.isSafeInteger(catalogConcurrency)||catalogConcurrency<1)throw Error('OREILLY_CATALOG_MODE_INVALID');
  if(catalogReadMode==='parallel'&&singleUnitMode!=='neighbor-stores')throw Error('OREILLY_PARALLEL_CATALOG_CONFIG_INVALID');
  this.singleDefaultContext=singleDefaultContext;
  this.browser=browser;this.assignments=assignments;this.stores=stores;this.options={concurrencyPerStore,detailConcurrency,cartSetup,inventoryReadMode,singleUnitMode,catalogReadMode,catalogConcurrency};this.onResponse=onResponse;this.workers=[];this.gate=createRequestGate({concurrency:requestConcurrency});
  this.initializeBrowser=initializeBrowser;this.startupGate=startupGate;this.browserPreparations=[];this.nativeObservers=[];this.nativeAccessFailure=null;
 }
 observeNativeAccess(page){
  const requests=new WeakSet(),onRequest=request=>requests.add(request);
  const listener=response=>{
   let url;try{url=new URL(response.url());}catch{return;}
   if(url.origin!=='https://www.oreillyauto.com'||![403,429].includes(response.status()))return;
   const request=response.request();if(!requests.has(request))return;
   const document=request.resourceType()==='document'&&request.frame()===page.mainFrame();
   if(!document&&!['/header/search','/stores/select-closest-store'].includes(url.pathname))return;
   // Preserve the initiating failure; follow-on denials must not replace its cause.
   this.nativeAccessFailure??={path:url.pathname,status:response.status()};this.gate.stop();this.startupGate.stop();
  };
  page.on('request',onRequest);page.on('response',listener);this.nativeObservers.push(()=>{page.off('request',onRequest);page.off('response',listener);});
 }
 sessionPolicySatisfied(){
  if(!this.singleDefaultContext)return true;
  return this.assignments.length===1&&this.browser.browserContexts().length===1;
 }
 async start(){
  if(this.service?.pending)throw Error('OREILLY_LOOKUP_BUSY');
  if(this.gate.blocked)throw Error('OREILLY_POOL_BLOCKED');
  for(const remove of this.nativeObservers)remove();this.nativeObservers=[];
  this.service=null;this.browserPreparations=[];
  workerPlan(this.assignments,this.stores);
  if(!this.sessionPolicySatisfied())throw Error('OREILLY_SINGLE_DEFAULT_CONTEXT_REQUIRED');
  const pages=await this.browser.pages(),workers=[];
  for(const assignment of this.assignments){
   const page=pages.find(p=>p.target()._targetId===assignment.pageId);
   if(!page)throw Error('OREILLY_PAGE_MISSING');
   if(this.singleDefaultContext&&page.browserContext()!==this.browser.defaultBrowserContext())throw Error('OREILLY_SINGLE_DEFAULT_CONTEXT_REQUIRED');
   const sessionId=page.browserContext().id||'default';
   if(workers.some(w=>w.sessionId===sessionId))throw Error('OREILLY_SESSION_ISOLATION_UNVERIFIED');
   if(this.initializeBrowser){
    this.browserPreparations.push(await this.startupGate.run(()=>prepareBrowserPage(page)));
    this.observeNativeAccess(page);
   }
   const storeIds=(assignment.storeIds||[assignment.storeId]).map(String);
   const laneId=workers.length;
   const transport=createTransport(page,{gate:this.gate,onResponse:r=>this.onResponse?.({...r,laneId})});
   // Inspect before changing any session state. A prepared pool already has
   // its store selected; repeating that write adds load without readiness value.
   const desiredStore=String(assignment.catalogStoreIds?.[0]||storeIds[0]);
   let cart=inspectCart((await transport.request('/cart')).text);
   if(cart.itemCount||cart.items.length)throw Error('OREILLY_CART_CLEANUP_REQUIRED');
   if(cart.storeId!==desiredStore){
    await transport.selectStore(desiredStore);
    cart=inspectCart((await transport.request('/cart')).text);
    if(cart.storeId!==desiredStore)throw Error('OREILLY_STORE_MISMATCH');
    if(cart.itemCount||cart.items.length)throw Error('OREILLY_CART_CLEANUP_REQUIRED');
   }
   if(this.options.cartSetup==='shopping-list'){
    const lists=await transport.json('/shopping-list/getAllShoppingListsForCustomer');
    if(lists.error!==false||!Array.isArray(lists.shoppingLists)||!lists.shoppingLists.some(l=>l.isDefaultShoppingList))throw Error('OREILLY_SHOPPING_LIST_NOT_READY');
    if(inspectList(await transport.json('/shopping-list/viewGuestShoppingList')).items.length)throw Error('OREILLY_SHOPPING_LIST_CLEANUP_REQUIRED');
   }
   workers.push({page,sessionId,storeIds,currentStoreId:cart.storeId,catalogStoreIds:assignment.catalogStoreIds,transport,shardIndex:assignment.shardIndex??0,shardCount:assignment.shardCount??1});
  }
  workerPlan(workers,this.stores);
  this.workers=workers;this.service=new OreillyService({workers,stores:this.stores,...this.options});
 }
 async probeAccess(){
  if(this.service?.pending||this.gate.active||this.gate.queued)throw Error('OREILLY_LOOKUP_BUSY');
  if(!this.status().ready)throw Error('OREILLY_POOL_NOT_READY');
  for(const w of this.workers){
   const response=await w.transport.request('/cart');let cart;
   try{cart=inspectCart(response.text);}catch(e){if((e.code||'').startsWith('OREILLY_CART_')||e.code==='OREILLY_GUEST_SESSION_REQUIRED')w.cartUnusable=true;throw e;}
   if(cart.itemCount||cart.items.length){w.cartUnusable=true;throw Error('OREILLY_CART_CLEANUP_REQUIRED');}
   if(cart.storeId!==w.currentStoreId)throw Error('OREILLY_STORE_MISMATCH');
   if(this.options.cartSetup==='shopping-list'&&inspectList(await w.transport.json('/shopping-list/viewGuestShoppingList')).items.length){w.cartUnusable=true;throw Error('OREILLY_SHOPPING_LIST_CLEANUP_REQUIRED');}
  }
 }
 status(){return {retailer:'oreilly',singleDefaultContext:this.singleDefaultContext,sessionPolicySatisfied:this.sessionPolicySatisfied(),ready:!!this.service&&this.browser.connected&&this.sessionPolicySatisfied()&&this.workers.every(w=>!w.page.isClosed()&&!w.transport.blocked&&!w.cartUnusable),sessions:this.workers.length,totalStores:this.stores.length,blocked:this.gate.blocked,startupBlocked:this.startupGate.blocked,nativeAccessFailure:this.nativeAccessFailure,cleanupRequiredSessions:this.workers.filter(w=>w.cartUnusable).length};}
 dispose(){
  if(this.service?.pending||this.gate.active||this.gate.queued)throw Error('OREILLY_LOOKUP_BUSY');
  for(const remove of this.nativeObservers)remove();this.nativeObservers=[];
  this.gate.stop();this.service=null;
 }
 lookup(input){if(!this.status().ready)return Promise.reject(Error('OREILLY_POOL_NOT_READY'));return this.service.lookup(input);}
}
module.exports={OreillyRuntime};
