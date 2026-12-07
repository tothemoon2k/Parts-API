const test=require('node:test'),assert=require('node:assert/strict');
const{inspectList,createShoppingCart}=require('../lib/retailers/oreilly/shopping-cart.cjs');
const{workerPlan}=require('../lib/retailers/oreilly/worker-plan.cjs');
const parts=Array.from({length:7},(_,i)=>({key:'ABC|'+i,lineCode:'ABC',itemNumber:String(i),sku:String(100+i)}));
function fixture({initial=[],clamp=false,omit=false,moveFailure=false,foreign=false}={}){
 let items=[...initial],active=0,peak=0;const calls=[],cart=[];
 const transport={async json(path,body){calls.push({path,body});
  if(path==='/shopping-list/viewGuestShoppingList')return{error:false,shoppingListId:1,totalCount:items.reduce((n,i)=>n+i.quantity,0),shoppingListItems:items};
  if(path==='/shopping-list/addProductToShoppingList'){active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,1));active--;const item={lineCodeItemNumber:body.lineCodeItemNumber,quantity:clamp?1:body.quantity};if(!omit)items.push(item);return{shoppingListId:1,addedItem:item};}
  if(path==='/cart/add'){if(moveFailure)throw Error('move timeout');cart.push(...body.requestDTOs.filter(p=>items.some(i=>i.lineCodeItemNumber.lineCode===p.lineCodeItemNumber.lineCode&&i.lineCodeItemNumber.itemNumber===p.lineCodeItemNumber.itemNumber)));items=foreign?[{lineCodeItemNumber:{lineCode:'OTHER',itemNumber:'X'},quantity:1}]:[];return{error:false,totalItemsAddedToCart:cart.reduce((n,i)=>n+i.quantity,0)};}
  if(path==='/shopping-list/removeShoppingListItems'){const keys=new Set(body.productsToRemove.map(p=>p.lineCode+'|'+p.itemNumber));items=items.filter(i=>!keys.has(i.lineCodeItemNumber.lineCode+'|'+i.lineCodeItemNumber.itemNumber));return{error:false};}
  throw Error('unexpected endpoint');
 }};return{transport,calls,cart,items:()=>items,peak:()=>peak};
}
test('shopping list batches every requested quantity into pickup cart after verifying persisted items',async()=>{for(const requestedQuantity of [5,17]){const f=fixture(),s=createShoppingCart({transport:f.transport,parts,requestedQuantity});await s.populate();await s.cleanup();assert.equal(f.cart.length,7);assert.ok(f.cart.every(i=>i.quantity===requestedQuantity&&i.itemAttributes.FULFILLMENT_TYPE==='PHYSICAL_PICKUP'));assert.ok(f.peak()>1&&f.peak()<=4);assert.equal(f.items().length,0);}});
test('shopping list clamping or missing persisted additions cannot be accepted',async()=>{for(const options of [{clamp:true},{omit:true}]){const f=fixture(options),s=createShoppingCart({transport:f.transport,parts,requestedQuantity:17});await assert.rejects(s.populate(),/SHOPPING_LIST_ADD_FAILED|CART_ADD_INCOMPLETE/);await s.cleanup();assert.equal(f.cart.length,0);assert.equal(f.items().length,0);}});
test('failed move drains writes and cleans only owned shopping-list entries',async()=>{const f=fixture({moveFailure:true}),s=createShoppingCart({transport:f.transport,parts,requestedQuantity:5});await assert.rejects(s.populate(),/move timeout/);await s.cleanup();assert.equal(f.items().length,0);});
test('pre-existing or foreign shopping-list items are never removed',async()=>{const original={lineCodeItemNumber:{lineCode:'OTHER',itemNumber:'X'},quantity:1};const f=fixture({initial:[original]}),s=createShoppingCart({transport:f.transport,parts,requestedQuantity:5});await assert.rejects(s.populate(),/NOT_EMPTY/);await s.cleanup();assert.deepEqual(f.items(),[original]);assert.equal(f.calls.length,1);const g=fixture({foreign:true}),t=createShoppingCart({transport:g.transport,parts,requestedQuantity:5});await t.populate();await assert.rejects(t.cleanup(),/FOREIGN_ITEM/);assert.deepEqual(g.items(),[original]);});
test('v2 list quantity-one corruption and duplicate identities are rejected',()=>{assert.throws(()=>inspectList({error:false,shoppingListId:1,totalCount:1,shoppingListItems:[{lineCodeItemNumber:{lineCode:'A',itemNumber:'B'},quantity:1},{lineCodeItemNumber:{lineCode:'A',itemNumber:'C'},quantity:1}]}),/COUNT_MISMATCH/);assert.throws(()=>inspectList({error:false,shoppingListId:1,totalCount:2,shoppingListItems:Array(2).fill({lineCodeItemNumber:{lineCode:'A',itemNumber:'B'},quantity:1})}),/COUNT_MISMATCH/);});
const stores=[{id:'1'},{id:'2'}];
const workers=stores.flatMap(s=>Array.from({length:3},(_,shardIndex)=>({storeIds:[s.id],shardIndex,shardCount:3})));
test('shards cover each SKU exactly once per store with one catalog reader per store',()=>{const plan=workerPlan(workers,stores);assert.equal(plan.catalogWorkers.length,2);for(const store of stores){const assigned=workers.filter(w=>w.storeIds.includes(store.id)).flatMap(w=>plan.partsFor(w,parts));assert.equal(assigned.length,parts.length);assert.deepEqual(new Set(assigned.map(p=>p.key)),new Set(parts.map(p=>p.key)));}});
test('missing, duplicate, inconsistent and invalid shards fail before source mutations',()=>{for(const ws of [workers.slice(1),workers.map((w,i)=>i===1?{...w,shardIndex:0}:w),workers.map((w,i)=>i===1?{...w,shardCount:2}:w),workers.map((w,i)=>i===1?{...w,storeIds:['1','2']}:w),workers.map((w,i)=>i===1?{...w,shardIndex:-1}:w)])assert.throws(()=>workerPlan(ws,stores),/POOL_INCOMPLETE|SHARDS_INVALID/);});
test('unsharded workers preserve original store-group assignment',()=>{const w={storeIds:['1','2']},plan=workerPlan([w],stores);assert.deepEqual(plan.catalogWorkers,[w]);assert.deepEqual(plan.partsFor(w,parts),parts);});

test('one pool-wide gate bounds requests across all browser contexts',async()=>{
 const{createRequestGate}=require('../lib/retailers/oreilly/request-gate.cjs');const gate=createRequestGate({concurrency:2});let active=0,peak=0;
 const results=await Promise.all(Array.from({length:9},(_,i)=>gate.run(async()=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,2));active--;return i;})));
 assert.deepEqual(results,Array.from({length:9},(_,i)=>i));assert.equal(peak,2);assert.equal(gate.queued,0);
});
test('a denial cancels queued requests across contexts and prevents any retry',async()=>{
 const{createRequestGate}=require('../lib/retailers/oreilly/request-gate.cjs'),{createTransport}=require('../lib/retailers/oreilly/transport.cjs');const gate=createRequestGate({concurrency:1});let calls=0;
 const page={evaluate:async()=>{calls++;return{status:403,url:'https://www.oreillyauto.com/cart',text:'Denied'};}};
 const a=createTransport(page,{gate}),b=createTransport(page,{gate});const r=await Promise.allSettled([a.request('/cart'),b.request('/cart'),b.request('/shopping-list/viewGuestShoppingList')]);
 assert.ok(r.every(x=>x.status==='rejected'));assert.equal(calls,1);assert.equal(a.blocked,true);assert.equal(b.blocked,true);await assert.rejects(b.request('/cart'),/SESSION_UNAVAILABLE/);assert.equal(calls,1);
});
test('runtime initializes and checks guest lists before enabling the batch path',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');
 for(const preexisting of [false,true]){
  const paths=[],html='<script>window._ost = '+JSON.stringify({selectedStore:{id:'1'},selectedVehicle:{vehicleId:'vehicle'},user:{isLoggedIn:false,isAccountUser:false},cart:{itemCount:0}})+'</script>';
  const page={target:()=>({_targetId:'page'}),browserContext:()=>({id:'context'}),isClosed:()=>false,evaluate:async(fn,args)=>{const path=new URL(args.url).pathname;paths.push(path);let text=html;if(path==='/shopping-list/getAllShoppingListsForCustomer')text=JSON.stringify({error:false,shoppingLists:[{isDefaultShoppingList:true,shoppingListId:1}]});if(path==='/shopping-list/viewGuestShoppingList')text=JSON.stringify({error:false,shoppingListId:1,totalCount:preexisting?1:0,shoppingListItems:preexisting?[{lineCodeItemNumber:{lineCode:'OTHER',itemNumber:'X'},quantity:1}]:[]});return{status:200,url:args.url,text};}};
  const runtime=new OreillyRuntime({browser:{connected:true,pages:async()=>[page]},assignments:[{pageId:'page',storeIds:['1']}],stores:[{id:'1'}],cartSetup:'shopping-list'});
  if(preexisting){await assert.rejects(runtime.start(),/CLEANUP_REQUIRED/);assert.equal(runtime.status().ready,false);}else{await runtime.start();assert.equal(runtime.status().ready,true);}
  assert.ok(paths.indexOf('/shopping-list/getAllShoppingListsForCustomer')<paths.indexOf('/shopping-list/viewGuestShoppingList'));assert.ok(!paths.some(p=>p.includes('remove')||p.includes('/cart/add')));
 }
});

test('catalog stores can run in parallel while each small cart covers several stores',()=>{
 const allStores=Array.from({length:9},(_,i)=>({id:String(i+1)}));const ws=allStores.map((store,i)=>({catalogStoreIds:[store.id],storeIds:allStores.slice(Math.floor(i/3)*3,Math.floor(i/3)*3+3).map(s=>s.id),shardIndex:i%3,shardCount:3}));const plan=workerPlan(ws,allStores);
 assert.equal(plan.catalogWorkers.length,9);assert.deepEqual(ws.flatMap(plan.catalogStores),allStores.map(s=>s.id));
 for(const store of allStores){const assigned=ws.filter(w=>w.storeIds.includes(store.id)).flatMap(w=>plan.partsFor(w,parts));assert.equal(assigned.length,parts.length);assert.equal(new Set(assigned.map(p=>p.key)).size,parts.length);}
 const invalid=ws.map((w,i)=>i===1?{...w,catalogStoreIds:['1']}:w);assert.throws(()=>workerPlan(invalid,allStores),/CATALOG_ASSIGNMENTS_INVALID/);
});
