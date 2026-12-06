const test=require('node:test'),assert=require('node:assert/strict');
const {Runtime}=require('../runtime.cjs');
function fixture(){const r=new Runtime({log:()=>{}});r.stores=[{id:'121'},{id:'481'}];const closed=[];r.workers=r.stores.map(s=>({storeNumber:s.id,ready:true,api:{blocked:false,unavailable:false},context:{close:async()=>closed.push(s.id)}}));r.state='ready';return {r,closed};}
test('one recovery pass replaces only failed workers and preserves healthy sessions',async()=>{const {r,closed}=fixture();r.workers[0].api.blocked=true;const healthy=r.workers[1],prepared=[];r.prepare=async s=>{prepared.push(s.id);return {storeNumber:s.id,ready:true,api:{blocked:false,unavailable:false}};};await r.recover();assert.deepEqual(closed,['121']);assert.deepEqual(prepared,['121']);assert.equal(r.workers.find(w=>w.storeNumber===healthy.storeNumber),healthy);assert.equal(r.status().ready,true);await r.recover();assert.deepEqual(prepared,['121']);});
test('failed recovery leaves pool unavailable rather than reporting ready',async()=>{const {r}=fixture();r.workers[0].api.blocked=true;r.prepare=async()=>{throw Error('ERROR_CAPTCHA_UNSOLVABLE');};await r.recover();assert.equal(r.status().ready,false);assert.equal(r.failure,'ERROR_CAPTCHA_UNSOLVABLE');});

test('resume fills missing stores without recreating successful contexts',async()=>{const {r}=fixture();r.workers.pop();const healthy=r.workers[0];let calls=0;r.prepare=async s=>{calls++;if(calls===1)throw Error('CAPTCHA_SOLUTION_NOT_ACCEPTED');return {storeNumber:s.id,ready:true,api:{}};};await r.fillPool();assert.equal(r.status().ready,false);assert.equal(r.status().readyStores,1);await r.fillPool();assert.equal(r.status().ready,true);assert.equal(r.workers[0],healthy);assert.equal(calls,2);});
test('parallel preparation coalesces and an individual failure preserves other stores',async()=>{const {r}=fixture();r.stores.push({id:'2407'},{id:'235'});r.workers=[];const prepared=[];r.prepare=async s=>{prepared.push(s.id);await new Promise(resolve=>setImmediate(resolve));if(s.id==='481')throw Error('CAPTCHA_SOLUTION_NOT_ACCEPTED');return {storeNumber:s.id,ready:true,api:{}};};const a=r.fillPool(),b=r.fillPool();assert.equal(a,b);await a;assert.equal(r.status().ready,false);assert.equal(r.status().readyStores,3);assert.deepEqual(prepared,['121','481','2407','235']);});
test('account-wide failure stops additional preparation',async()=>{const {r}=fixture();r.workers=[];let calls=0;r.prepare=async()=>{calls++;throw Error('CAPTCHA_DAILY_LIMIT');};await r.fillPool();assert.equal(calls,1);assert.equal(r.status().ready,false);});
test('an IP rejection on an isolated store route does not stop other routes',async()=>{const {r}=fixture();r.storeRoutes={};r.workers=[];const prepared=[];r.prepare=async s=>{prepared.push(s.id);if(s.id==='121')throw Object.assign(Error('CAPTCHA_PROXY_REJECTED'),{code:'CAPTCHA_PROXY_REJECTED'});return {storeNumber:s.id,ready:true,api:{}};};await r.fillPool();assert.deepEqual(prepared,['121','481']);assert.equal(r.status().readyStores,1);assert.equal(r.status().ready,false);});

for(const code of ['PROXY_TRAFFIC_LIMIT','PROXY_RATE_LIMITED'])test(code+' halts all routes while preserving healthy workers',async()=>{const {r}=fixture();r.storeRoutes={};r.stores.push({id:'2407'},{id:'235'},{id:'263'});const healthy=r.workers[0];r.workers=[healthy];let calls=0;r.prepare=async()=>{calls++;throw Object.assign(Error(code),{code});};await r.fillPool();assert.ok(calls<=2,'only already-dispatched preparations may finish');assert.equal(r.workers[0],healthy);assert.equal(r.status().ready,false);assert.equal(r.failure,code);});

test('two-store groups establish their first store sequentially and bound active groups to three',async()=>{const {r}=fixture();r.workers=[];r.stores=Array.from({length:8},(_,i)=>({id:String(i)}));r.storeRoutes={allowSharedRoutes:true,get:async id=>({upstream:'group-'+Math.floor(Number(id)/2)})};const active=new Set(),prepared=[];let max=0;r.prepare=async store=>{const g=Math.floor(Number(store.id)/2);assert.equal(active.has(g),false);active.add(g);max=Math.max(max,active.size);await new Promise(resolve=>setImmediate(resolve));active.delete(g);prepared.push(store.id);return {storeNumber:store.id,ready:true,api:{}};};await r.fillPool();assert.equal(max,3);assert.equal(prepared.length,8);assert.equal(r.status().ready,true);});
test('shared route seed remains bound to browser, UA and exit, and never crosses routes',t=>{const fs=require('fs'),os=require('os'),path=require('path'),{saveSeed}=require('../lib/verification-seed.cjs');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'route-seed-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const {r}=fixture();r.storeRoutes={allowSharedRoutes:true};r.shareVerification=true;const identity={browserVersion:'Chrome/158',userAgent:'native-UA',egressIp:'192.0.2.1'},source=path.join(dir,'source.json'),absent=path.join(dir,'absent.json');saveSeed(source,[{name:'datadome',value:'V'.repeat(128),domain:'.autozone.com',path:'/'},{name:'preferredStore',value:'121',domain:'.autozone.com',path:'/'}],identity);r.sharedRouteSeeds.set('route-a',source);assert.equal(r.loadWorkerSeed({upstream:'route-a'},absent,identity).length,1);assert.deepEqual(r.loadWorkerSeed({upstream:'route-b'},absent,identity),[]);assert.deepEqual(r.loadWorkerSeed({upstream:'route-a'},absent,{...identity,egressIp:'192.0.2.2'}),[]);r.shareVerification=false;assert.deepEqual(r.loadWorkerSeed({upstream:'route-a'},absent,identity),[]);assert.equal(r.loadWorkerSeed({upstream:'route-a'},source,identity).length,1);r.shareVerification=true;r.storeRoutes.allowSharedRoutes=false;assert.deepEqual(r.loadWorkerSeed({upstream:'route-a'},absent,identity),[]);});

test('a verified group prepares at most two more stores concurrently',async()=>{const {r}=fixture();r.workers=[];r.stores=Array.from({length:7},(_,i)=>({id:String(i)}));r.storeRoutes={allowSharedRoutes:true,get:async()=>({upstream:'one-group'})};let active=0,max=0,firstFinished=false;r.prepare=async store=>{if(store.id!=='0')assert.equal(firstFinished,true);active++;max=Math.max(max,active);await new Promise(resolve=>setImmediate(resolve));if(store.id==='0')firstFinished=true;active--;return {storeNumber:store.id,ready:true,api:{}};};await r.fillPool();assert.equal(max,2);assert.equal(r.status().ready,true);assert.equal(r.workers.length,7);});

test('a dead shared exit stops its group without preventing a healthy group preparing',async()=>{
 const {r}=fixture();r.workers=[];r.stores=[{id:'1'},{id:'2'},{id:'3'},{id:'4'}];
 r.storeRoutes={allowSharedRoutes:true,get:async id=>({upstream:Number(id)<3?'dead':'healthy'})};
 const called=[];r.prepare=async s=>{called.push(s.id);if(s.id==='1')throw Object.assign(Error('PROXY_EXIT_UNAVAILABLE'),{code:'PROXY_EXIT_UNAVAILABLE'});return {storeNumber:s.id,ready:true,api:{}};};
 await r.fillPool();assert.deepEqual(called.sort(),['1','3','4']);assert.equal(r.status().readyStores,2);assert.equal(r.status().ready,false);
});
test('a dead default exit stops preparation after the first failed store',async()=>{
 const {r}=fixture();r.workers=[];let calls=0;r.prepare=async()=>{calls++;throw Error('PROXY_SESSION_FAILED');};
 await r.fillPool();assert.equal(calls,1);assert.equal(r.failure,'PROXY_SESSION_FAILED');
});
test('shared exit rejection invalidates earlier ready siblings but preserves independent routes',async()=>{
 const {r}=fixture();r.stores.push({id:'2407'});
 r.workers[0].routeKey='rejected';r.workers[1].routeKey='healthy';
 const healthy=r.workers[1];r.storeRoutes={allowSharedRoutes:true,get:async()=>({upstream:'rejected'})};
 r.sharedRouteSeeds.set('rejected','old-verification');
 r.prepare=async()=>{throw Error('CAPTCHA_PROXY_REJECTED');};
 await r.fillPool();assert.equal(r.status().readyStores,1);assert.equal(r.workers[0].ready,false);
 assert.equal(r.workers[1],healthy);assert.equal(healthy.ready,true);assert.equal(r.sharedRouteSeeds.has('rejected'),false);
});
test('an already-running preparation cannot revive a route rejected by its sibling',async()=>{
 const {r}=fixture();r.stores=[{id:'1'},{id:'2'},{id:'3'}];r.workers=[];
 r.storeRoutes={allowSharedRoutes:true,get:async()=>({upstream:'shared'})};
 let release;const wait=new Promise(resolve=>{release=resolve;});
 r.prepare=async s=>{
  if(s.id==='2'){await new Promise(resolve=>setImmediate(resolve));release();throw Error('CAPTCHA_PROXY_REJECTED');}
  if(s.id==='3'){await wait;await new Promise(resolve=>setImmediate(resolve));}
  return {storeNumber:s.id,routeKey:'shared',ready:true,api:{}};
 };
 await r.fillPool();assert.equal(r.status().readyStores,0);assert.equal(r.status().ready,false);
 assert.equal(r.workers.length,2);
});
test('default shared exit rejection invalidates earlier ready workers',async()=>{
 const {r}=fixture();r.workers.pop();r.prepare=async()=>{throw Error('PROXY_EXIT_UNAVAILABLE');};
 await r.fillPool();assert.equal(r.status().readyStores,0);assert.equal(r.workers[0].ready,false);
});
test('unsupported solver challenge stops its group without declaring healthy siblings rejected',async()=>{
 const {r}=fixture();r.stores.push({id:'2407'});r.workers=[r.workers[0]];r.workers[0].routeKey='shared';
 r.storeRoutes={allowSharedRoutes:true,get:async()=>({upstream:'shared'})};let calls=0;
 r.prepare=async()=>{calls++;throw Error('CAPTCHA_CHALLENGE_UNSUPPORTED');};
 await r.fillPool();assert.equal(calls,1);assert.equal(r.status().readyStores,1);assert.equal(r.status().ready,false);
});
test('a later independent failure can recover again without recreating healthy workers',async()=>{const {r}=fixture();r.workers[0].ready=false;let prepared=0;r.prepare=async s=>{prepared++;return {storeNumber:s.id,ready:true,api:{blocked:false,unavailable:false}}};await r.recover();r.workers[1].ready=false;await r.recover();assert.equal(prepared,2);assert.equal(r.status().ready,true)});
test('manual repair cannot replace sessions during an active lookup',async()=>{const {r}=fixture();r.lookupActive=true;r.workers[0].ready=false;await r.recover();await assert.rejects(r.fillPool(),/LOOKUP_BUSY/);assert.equal(r.workers[0].ready,false)});
