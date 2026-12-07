const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const{prepareBrowserPage}=require('../lib/retailers/oreilly/browser-readiness.cjs');
function page(plan){const p=new EventEmitter(),frame={};p.mainFrame=()=>frame;p.isClosed=()=>false;p.evaluate=async()=>({siteReady:true,selectedStoreReady:false});const emit=(path,status,type='xhr',main=true,deferred=false)=>{const request={resourceType:()=>type,frame:()=>main?frame:{}};p.emit('request',request);const respond=()=>p.emit('response',{url:()=> 'https://www.oreillyauto.com'+path,status:()=>status,request:()=>request});if(deferred)return respond;respond();};p.respond=emit;p.goto=async()=>{plan(emit);};return p;}
const {createStartupGate}=require('../lib/retailers/oreilly/startup-gate.cjs');
const options={settleMs:0,pollMs:1,timeoutMs:100};
test('homepage success alone is not browser readiness',async()=>{const p=page(emit=>emit('/',200,'document'));await assert.rejects(prepareBrowserPage(p,{...options,timeoutMs:10}),/BROWSER_NOT_READY/);assert.equal(p.listenerCount('response'),0);});
test('native startup challenge and reload can complete before readiness',async()=>{const p=page(emit=>{emit('/',200,'document');emit('/header/search',429);emit('/stores/select-closest-store',429);emit('/',200,'document');emit('/header/search',200);emit('/stores/select-closest-store',200);});const r=await prepareBrowserPage(p,options);assert.equal(r.generations,2);assert.equal(r.nativeChallengeResponses,2);assert.equal(p.listenerCount('response'),0);});
test('a new document invalidates earlier successful native requests',async()=>{const p=page(emit=>{emit('/',200,'document');emit('/header/search',200);emit('/stores/select-closest-store',200);emit('/',200,'document');emit('/header/search',200);});await assert.rejects(prepareBrowserPage(p,{...options,timeoutMs:10}),/BROWSER_NOT_READY/);});
test('native hard denial is not retried or accepted as readiness',async()=>{let navigations=0;const p=page(emit=>{navigations++;emit('/',200,'document');emit('/header/search',403);emit('/stores/select-closest-store',200);});await assert.rejects(prepareBrowserPage(p,options),e=>e.code==='OREILLY_BROWSER_ACCESS_DENIED'&&e.diagnostics.observations.some(o=>o.status===403));assert.equal(navigations,1);});
test('readiness still requires the site application to initialize',async()=>{const p=page(emit=>{emit('/',200,'document');emit('/header/search',200);emit('/stores/select-closest-store',200);});p.evaluate=async()=>false;await assert.rejects(prepareBrowserPage(p,{...options,timeoutMs:10}),/BROWSER_NOT_READY/);});

test('late AJAX responses from an earlier document cannot satisfy new-document readiness',async()=>{const p=page(emit=>{emit('/',200,'document');const old=emit('/header/search',200,'xhr',true,true);emit('/',200,'document');emit('/stores/select-closest-store',200);old();});await assert.rejects(prepareBrowserPage(p,{...options,timeoutMs:10}),/BROWSER_NOT_READY/);assert.equal(p.listenerCount('request'),0);});

test('staging runtime rejects a native page denial before issuing adapter calls',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');const p=page(emit=>{emit('/',200,'document');emit('/header/search',403);});let calls=0;p.target=()=>({_targetId:'one'});p.browserContext=()=>({id:'isolated'});p.evaluate=async()=>{calls++;throw Error('must not issue adapter request');};const runtime=new OreillyRuntime({browser:{connected:true,pages:async()=>[p]},assignments:[{pageId:'one',storeIds:['1']}],stores:[{id:'1'}],initializeBrowser:true,startupGate:createStartupGate({intervalMs:0})});await assert.rejects(runtime.start(),/BROWSER_ACCESS_DENIED/);assert.equal(calls,0);assert.equal(runtime.status().ready,false);
});
test('staging runtime verifies the empty guest cart after native page readiness',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');const p=page(emit=>{emit('/',200,'document');emit('/header/search',200);emit('/stores/select-closest-store',200);});const calls=[];p.target=()=>({_targetId:'one'});p.browserContext=()=>({id:'isolated'});p.evaluate=async(fn,args)=>{if(!args)return {siteReady:true,selectedStoreReady:false};calls.push(new URL(args.url).pathname);return{status:200,url:args.url,text:'<script>window._ost = '+JSON.stringify({selectedStore:{id:'1'},cart:{itemCount:0},user:{isLoggedIn:false,isAccountUser:false}})+'</script>'};};const runtime=new OreillyRuntime({browser:{connected:true,pages:async()=>[p]},assignments:[{pageId:'one',storeIds:['1']}],stores:[{id:'1'}],initializeBrowser:true,startupGate:createStartupGate({intervalMs:0})});await runtime.start();assert.equal(runtime.status().ready,true);assert.equal(runtime.browserPreparations.length,1);assert.deepEqual(calls,['/cart']);
});

test('returning browser with a selected store does not require a geolocation request the site skips',async()=>{const p=page(emit=>{emit('/',200,'document');emit('/header/search',200);});p.evaluate=async()=>({siteReady:true,selectedStoreReady:true});const r=await prepareBrowserPage(p,options);assert.equal(r.generations,1);assert.equal(r.nativeChallengeResponses,0);});


test('a shared startup denial prevents another pool from navigating or calling the adapter',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');const gate=createStartupGate({intervalMs:0});let secondNavigations=0,adapterCalls=0;
 const first=page(emit=>{emit('/',200,'document');emit('/header/search',403);});
 const second=page(emit=>{secondNavigations++;emit('/',200,'document');emit('/header/search',200);});
 function runtime(p,id){p.target=()=>({_targetId:id});p.browserContext=()=>({id});p.evaluate=async()=>{adapterCalls++;throw Error('adapter must not run');};return new OreillyRuntime({browser:{connected:true,pages:async()=>[p]},assignments:[{pageId:id,storeIds:['1']}],stores:[{id:'1'}],initializeBrowser:true,startupGate:gate});}
 const a=runtime(first,'first'),b=runtime(second,'second');
 await assert.rejects(a.start(),/BROWSER_ACCESS_DENIED/);await assert.rejects(b.start(),/STARTUP_BLOCKED/);
 assert.equal(secondNavigations,0);assert.equal(adapterCalls,0);assert.equal(b.status().ready,false);assert.equal(b.status().startupBlocked,true);
});


test('native protected-request denial after readiness immediately disables the runtime',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');
 for(const status of [403,429]){
  const p=page(emit=>{emit('/',200,'document');emit('/header/search',200);});p.target=()=>({_targetId:'one'});p.browserContext=()=>({id:'one'});
  p.evaluate=async(fn,args)=>args?{status:200,url:args.url,text:'<script>window._ost = '+JSON.stringify({selectedStore:{id:'1'},cart:{itemCount:0},user:{isLoggedIn:false,isAccountUser:false}})+'</script>'}:{siteReady:true,selectedStoreReady:true};
  const runtime=new OreillyRuntime({browser:{connected:true,pages:async()=>[p]},assignments:[{pageId:'one',storeIds:['1']}],stores:[{id:'1'}],initializeBrowser:true,startupGate:createStartupGate({intervalMs:0})});
  await runtime.start();assert.equal(runtime.status().ready,true);
  p.respond('/missing-image.png',403,'image');assert.equal(runtime.status().ready,true);
  p.respond('/header/search',status);assert.equal(runtime.status().ready,false);assert.equal(runtime.status().blocked,true);assert.equal(runtime.status().startupBlocked,true);assert.deepEqual(runtime.status().nativeAccessFailure,{path:'/header/search',status});
  p.respond('/stores/select-closest-store',403);p.respond('/',429,'document');
  assert.deepEqual(runtime.status().nativeAccessFailure,{path:'/header/search',status},'later failures must not overwrite the first denial');
  await assert.rejects(runtime.lookup({}),/POOL_NOT_READY/);
 }
});

test('single-default-context staging rejects fresh-session pools before any retailer traffic',async()=>{
 const{OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');const defaultContext={},privateContext={id:'private'};let calls=0;
 const p=page(()=>{calls++;});p.target=()=>({_targetId:'one'});p.browserContext=()=>privateContext;
 const browser={connected:true,browserContexts:()=>[defaultContext,privateContext],defaultBrowserContext:()=>defaultContext,pages:async()=>[p]};
 const runtime=new OreillyRuntime({browser,assignments:[{pageId:'one',storeIds:['1']}],stores:[{id:'1'}],singleDefaultContext:true,initializeBrowser:true});
 await assert.rejects(runtime.start(),/SINGLE_DEFAULT_CONTEXT_REQUIRED/);assert.equal(calls,0);assert.equal(runtime.status().ready,false);
});

test('a retained runtime stops admitting lookups while additional diagnostic contexts exist',async()=>{
 const{OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');const defaultContext={};let contexts=[defaultContext];
 const p=page(emit=>{emit('/',200,'document');emit('/header/search',200);});p.target=()=>({_targetId:'one'});p.browserContext=()=>defaultContext;
 p.evaluate=async(fn,args)=>args?{status:200,url:args.url,text:'<script>window._ost = '+JSON.stringify({selectedStore:{id:'1'},cart:{itemCount:0},user:{isLoggedIn:false,isAccountUser:false}})+'</script>'}:{siteReady:true,selectedStoreReady:true};
 const browser={connected:true,browserContexts:()=>contexts,defaultBrowserContext:()=>defaultContext,pages:async()=>[p]};
 const runtime=new OreillyRuntime({browser,assignments:[{pageId:'one',storeIds:['1']}],stores:[{id:'1'}],singleDefaultContext:true,initializeBrowser:true,startupGate:createStartupGate({intervalMs:0})});
 await runtime.start();assert.equal(runtime.status().ready,true);contexts=[defaultContext,{id:'diagnostic'}];assert.equal(runtime.status().ready,false);assert.equal(runtime.status().sessionPolicySatisfied,false);await assert.rejects(runtime.lookup({}),/POOL_NOT_READY/);
 contexts=[defaultContext];assert.equal(runtime.status().ready,true);
});

test('invalid availability mode fails at runtime construction before browser startup',()=>{
 const{OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');assert.throws(()=>new OreillyRuntime({singleUnitMode:'guess'}),/SINGLE_UNIT_MODE_INVALID/);
});


test('disposing an idle runtime removes native observers without closing the browser',async()=>{
 const{OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');const p=page(emit=>{emit('/',200,'document');emit('/header/search',200);});p.target=()=>({_targetId:'one'});p.browserContext=()=>({id:'one'});
 p.evaluate=async(fn,args)=>args?{status:200,url:args.url,text:'<script>window._ost = '+JSON.stringify({selectedStore:{id:'1'},cart:{itemCount:0},user:{isLoggedIn:false,isAccountUser:false}})+'</script>'}:{siteReady:true,selectedStoreReady:true};
 const browser={connected:true,pages:async()=>[p]};const runtime=new OreillyRuntime({browser,assignments:[{pageId:'one',storeIds:['1']}],stores:[{id:'1'}],initializeBrowser:true,startupGate:createStartupGate({intervalMs:0})});await runtime.start();assert.equal(p.listenerCount('response'),1);
 runtime.service.pending={};assert.throws(()=>runtime.dispose(),/LOOKUP_BUSY/);assert.equal(p.listenerCount('response'),1);runtime.service.pending=null;runtime.dispose();assert.equal(p.listenerCount('response'),0);assert.equal(p.listenerCount('request'),0);assert.equal(browser.connected,true);assert.equal(runtime.status().ready,false);
});
