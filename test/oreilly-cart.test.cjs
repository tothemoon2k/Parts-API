const test=require('node:test'),assert=require('node:assert/strict');
const {inspectCart,validateCart,withCartInventory}=require('../lib/retailers/oreilly/cart-inventory.cjs');
const parts=[{sku:'11',lineCode:'ABC',itemNumber:'ONE',key:'ABC|ONE'},{sku:'22',lineCode:'ABC',itemNumber:'TWO',key:'ABC|TWO'}];
function fixture({loggedIn=false,clamp=false,removeFailure=false,addTimeout=false,initialItems=[],wrongStore=false,foreignAfterAdd=false,clearNoOp=false}={}){
 let items=[...initialItems],storeId='1',next=100,unusable=false;const calls=[];
 function html(renderStore=storeId){return `<script>window._ost = ${JSON.stringify({selectedStore:{id:wrongStore?'wrong':renderStore},selectedVehicle:{vehicleId:'vehicle'},user:{isLoggedIn:loggedIn,isAccountUser:loggedIn},cart:{itemCount:items.reduce((n,i)=>n+i.quantity,0)}})}</script>`+items.map(item=>{
  const now=item.quantity<=(renderStore==='1'?10:1);return `<article class="js-cart-item is-pickup" data-id="${item.sku}" data-itemid="${item.orderItemId}" data-itemlinecode="${item.lineCode}" data-itemnumber="${item.itemNumber}"><input name="productId" value="${item.sku}"><input name="orderItemId" value="${item.orderItemId}"><input name="preUpdateQuantity" value="${item.quantity}"><input name="quantity" value="${item.quantity}"><script>
window._${item.sku}_availPickup = true;
window._${item.sku}_inStoreNow = ${now};
window._${item.sku}_phoneNumber = '704555010${renderStore}';
window._${item.sku}_pickupTime = ${now?'null':"'Tomorrow'"};
</script></article>`;}).join('');}
 const transport={async request(path,body){calls.push({path,body});if(path==='/stores/set-store')storeId=String(body.storeId);if(path==='/cart/empty'){if(removeFailure)throw Error('failed removal');if(!clearNoOp)items=[];}return {text:html()};},async json(path,body,options){calls.push({path,body,options});if(path==='/cart/add/v2'){items.push(...body.requestDTOs.map(i=>({sku:String(i.productId),...i.lineCodeItemNumber,quantity:clamp?1:i.quantity,orderItemId:String(next++)})));if(foreignAfterAdd)items.push({sku:'999',lineCode:'FOREIGN',itemNumber:'OTHER',quantity:1,orderItemId:String(next++)});if(addTimeout)throw Object.assign(Error('timeout'),{code:'TIMEOUT'});return {error:false,totalItemsAddedToCart:body.requestDTOs.reduce((n,i)=>n+i.quantity,0)};}if(path==='/cart/remove/v2'){assert.equal(options.form,true);if(removeFailure)throw Error('failed removal');items=items.filter(i=>i.orderItemId!==body.orderItemId);return{};}throw Error('unexpected path');}};
 return {transport,html,calls,items:()=>items,onUnusable:()=>unusable=true,unusable:()=>unusable};
}
async function run(f,options={}){const rows=[];await withCartInventory({transport:f.transport,parts,requestedQuantity:5,vehicleId:'vehicle',storeIds:['1','2'],onUnusable:f.onUnusable,onStore:async(id,result)=>rows.push(...result),...options});return rows;}
test('quantity-aware cart validates positive and transfer-only stores, then clears every test item',async()=>{const f=fixture(),rows=await run(f);assert.equal(rows.length,4);assert.deepEqual(rows.map(r=>r.canFulfillNow),[true,true,false,false]);assert.ok(rows.every(r=>r.requestedQuantity===5&&r.quantity===null&&r.quantityVerified&&r.fulfillmentSource==='retailer_cart_quantity_validation'));assert.ok(rows.filter(r=>r.storeId==='2').every(r=>r.pickupAvailable===true&&r.pickupTime==='Tomorrow'));assert.equal(f.items().length,0);assert.equal(f.calls.filter(c=>c.path==='/cart/empty').length,1);});
test('cart validates actual quantity echoed by retailer instead of trusting the requested payload',async()=>{const f=fixture({clamp:true});await assert.rejects(run(f),/QUANTITY_MISMATCH/);assert.equal(f.items().length,0);});
test('store and vehicle echoes are required',async()=>{const f=fixture({wrongStore:true});await assert.rejects(run(f),/STORE_MISMATCH/);assert.equal(f.items().length,0);const s=fixture();await assert.rejects(run(s,{vehicleId:'wrong'}),/VEHICLE_MISMATCH/);assert.equal(s.calls.filter(c=>c.path==='/cart/add/v2').length,0);});
test('account or pre-existing carts are never modified',async()=>{for(const f of [fixture({loggedIn:true}),fixture({initialItems:[{...parts[0],orderItemId:'91',quantity:1}]})]){await assert.rejects(run(f),/GUEST_SESSION_REQUIRED|CART_NOT_EMPTY/);assert.equal(f.calls.filter(c=>c.path.startsWith('/cart/')&&c.path!=='/cart').length,0);}});
test('cleanup failures make the session unusable and prevent a successful result',async()=>{const f=fixture({removeFailure:true});await assert.rejects(run(f),/CLEANUP_FAILED/);assert.equal(f.unusable(),true);});
test('ambiguous add timeout still discovers and removes created guest items',async()=>{const f=fixture({addTimeout:true});await assert.rejects(run(f),/timeout/);assert.equal(f.items().length,0);assert.equal(f.unusable(),false);});
test('unknown flags cannot become false stock, while cleanup can still identify the line',async()=>{const f=fixture();await f.transport.json('/cart/add/v2',{requestDTOs:[{quantity:5,productId:11,lineCodeItemNumber:parts[0]}]});const snapshot=inspectCart(f.html().replace('window._11_inStoreNow = true;',''));assert.equal(snapshot.items[0].inStoreNow,null);assert.throws(()=>validateCart(snapshot,{parts:[parts[0]],storeId:'1',vehicleId:'vehicle',requestedQuantity:5}),/AVAILABILITY_INVALID/);});
test('wrong quantities, duplicate parts and pickup mode cannot masquerade as requested stock',async()=>{const f=fixture();await f.transport.json('/cart/add/v2',{requestDTOs:[{quantity:5,productId:11,lineCodeItemNumber:parts[0]}]});const opts={parts:[parts[0]],storeId:'1',vehicleId:'vehicle',requestedQuantity:5};assert.throws(()=>validateCart(inspectCart(f.html().replace('js-cart-item is-pickup','js-cart-item')),opts),/FULFILLMENT_MISMATCH/);assert.throws(()=>validateCart(inspectCart(f.html()),{...opts,parts}),/PARTS_INCOMPLETE/);assert.throws(()=>inspectCart(f.html().replace('name="quantity" value="5"','name="quantity" value="1"')),/QUANTITY_INVALID/);});

test('runtime refuses a leftover cart after restart before declaring the pool ready',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');const f=fixture({initialItems:[{...parts[0],orderItemId:'91',quantity:5}]});const calls=[];
 const page={target:()=>({_targetId:'page'}),browserContext:()=>({id:'isolated'}),isClosed:()=>false,evaluate:async(fn,args)=>{calls.push(new URL(args.url).pathname);return {status:200,url:args.url,text:args.url.endsWith('/stores/set-store')?'':f.html()};}};
 const runtime=new OreillyRuntime({browser:{connected:true,pages:async()=>[page]},assignments:[{pageId:'page',storeIds:['1']}],stores:[{id:'1'}]});await assert.rejects(runtime.start(),/CLEANUP_REQUIRED/);assert.equal(runtime.status().ready,false);assert.ok(!calls.some(p=>p.includes('remove')||p.includes('/add')));
});
test('HTTP 200 challenge content closes the transport instead of being treated as catalog data',async()=>{
 const {createTransport}=require('../lib/retailers/oreilly/transport.cjs');let calls=0;const transport=createTransport({evaluate:async()=>{calls++;return {status:200,url:'https://www.oreillyauto.com/cart',text:'<html><div id="akamai-protected-by">Protected</div></html>'};}});
 await assert.rejects(transport.request('/cart'),/UPSTREAM_BLOCKED/);assert.equal(transport.blocked,true);await assert.rejects(transport.request('/cart'),/SESSION_UNAVAILABLE/);assert.equal(calls,1);
});

test('bulk cleanup refuses foreign items and detects an ineffective clear response',async()=>{const f=fixture({foreignAfterAdd:true});await assert.rejects(run(f),/CLEANUP_FAILED/);assert.equal(f.unusable(),true);assert.equal(f.calls.filter(c=>c.path==='/cart/empty').length,0);assert.ok(f.items().some(i=>i.lineCode==='FOREIGN'));const g=fixture({clearNoOp:true});await assert.rejects(run(g),/CLEANUP_FAILED/);assert.equal(g.unusable(),true);assert.ok(g.items().length);});

const fragmentStores=[{id:'1',phone:'7045550101'},{id:'2',phone:'7045550102'}];
test('parallel fragments retain full-cart vehicle verification and verify post-read integrity',async()=>{
 const f=fixture(),calls=[];const reader={request:async id=>{calls.push(id);return{text:f.html(id)};}};const rows=await run(f,{storeReader:reader,stores:fragmentStores});assert.equal(rows.length,4);assert.deepEqual(rows.map(r=>r.canFulfillNow),[true,true,false,false]);assert.deepEqual(calls,['2']);assert.equal(f.items().length,0);
});
test('fragment server errors may retry once; denials and quantity mismatches may not',async()=>{
 for(const code of ['OREILLY_HTTP_500','UPSTREAM_BLOCKED','OREILLY_CART_QUANTITY_MISMATCH']){const f=fixture();let calls=0;const reader={request:async id=>{calls++;if(calls===1)throw Object.assign(Error(code),{code});return{text:f.html(id)};}};if(code==='OREILLY_HTTP_500'){await run(f,{storeReader:reader,stores:fragmentStores});assert.equal(calls,2);}else{await assert.rejects(run(f,{storeReader:reader,stores:fragmentStores}),new RegExp(code));assert.equal(calls,1);}assert.equal(f.items().length,0);}
});
test('unexpected cart replacement after fragment reads rejects otherwise complete inventory',async()=>{
 const f=fixture(),reader={request:async id=>{const text=f.html(id);await f.transport.request('/cart/empty');return{text};}};await assert.rejects(run(f,{storeReader:reader,stores:fragmentStores}),/PARTS_INCOMPLETE/);assert.equal(f.unusable(),true);assert.equal(f.items().length,0);
});

test('runtime readiness reads prepared store without a redundant selection write',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');const f=fixture(),calls=[];
 const page={target:()=>({_targetId:'page'}),browserContext:()=>({id:'isolated'}),isClosed:()=>false,evaluate:async(fn,args)=>{calls.push(new URL(args.url).pathname);return{status:200,url:args.url,text:f.html()};}};
 const runtime=new OreillyRuntime({browser:{connected:true,pages:async()=>[page]},assignments:[{pageId:'page',storeIds:['1']}],stores:[{id:'1'}]});await runtime.start();assert.equal(runtime.status().ready,true);assert.deepEqual(calls,['/cart']);
});
test('runtime verifies a changed store and rejects a cart changed during selection',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');
 for(const changed of [false,true]){const f=fixture();let selected=false;const calls=[];
 const page={target:()=>({_targetId:'page'}),browserContext:()=>({id:'isolated'}),isClosed:()=>false,evaluate:async(fn,args)=>{const path=new URL(args.url).pathname;calls.push(path);if(path==='/stores/set-store'){selected=true;if(changed)await f.transport.json('/cart/add/v2',{requestDTOs:[{quantity:1,productId:11,lineCodeItemNumber:parts[0]}]});}return{status:200,url:args.url,text:f.html(selected?'2':'1')};}};
 const runtime=new OreillyRuntime({browser:{connected:true,pages:async()=>[page]},assignments:[{pageId:'page',storeIds:['2']}],stores:[{id:'2'}]});if(changed)await assert.rejects(runtime.start(),/CLEANUP_REQUIRED/);else{await runtime.start();assert.equal(runtime.workers[0].currentStoreId,'2');}assert.deepEqual(calls,['/cart','/stores/set-store','/','/cart']);
 }
});

test('transport distinguishes missing responses from HTTP access denials without exposing error text',async()=>{
 const{createTransport}=require('../lib/retailers/oreilly/transport.cjs');
 for(const[message,code]of [['The operation was aborted due to timeout','OREILLY_TRANSPORT_TIMEOUT'],['Execution context was destroyed','OREILLY_BROWSER_CONTEXT_LOST'],['Failed to fetch secret-marker','OREILLY_TRANSPORT_FAILED']]){const events=[];const t=createTransport({evaluate:async()=>{throw Error(message);}},{onResponse:e=>events.push(e)});await assert.rejects(t.request('/cart/add',{}),e=>e.code===code&&!e.message.includes('secret-marker'));assert.equal(events[0].status,null);assert.equal(events[0].error,code);assert.equal(t.blocked,false);}
});
test('an interrupted mutation remains quarantined even when immediate cleanup finds an empty cart',async()=>{
 const f=fixture(),original=f.transport.json;f.transport.json=async(...args)=>{const r=await original(...args);if(args[0]==='/cart/add/v2')throw Object.assign(Error('timeout'),{code:'OREILLY_TRANSPORT_TIMEOUT'});return r;};await assert.rejects(run(f),/timeout/);assert.equal(f.items().length,0);assert.equal(f.unusable(),true);
});
test('a read timeout after acknowledged mutations does not force session replacement after verified cleanup',async()=>{
 const f=fixture(),original=f.transport.request;let reads=0;f.transport.request=async(...args)=>{if(args[0]==='/cart'&&++reads===2)throw Object.assign(Error('read timeout'),{code:'OREILLY_TRANSPORT_TIMEOUT'});return original(...args);};await assert.rejects(run(f),/read timeout/);assert.equal(f.items().length,0);assert.equal(f.unusable(),false);
});
