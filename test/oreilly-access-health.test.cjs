const test=require('node:test'),assert=require('node:assert/strict');
const {AccessHealth}=require('../lib/retailers/oreilly/access-health.cjs');
const {responseDiagnostic}=require('../lib/retailers/oreilly/diagnostics.cjs');
function setup(){let time=0,probes=0,ready=true;const c={current:{probeAccess:async()=>{probes++;}},status:()=>({ready}),start:async()=>{},maintain:async()=>{},lookup:async()=>({dataComplete:true}),close:async()=>{}};const h=new AccessHealth(c,{now:()=>time,intervalMs:120,maxAgeMs:180});return{h,c,advance:ms=>time+=ms,get probes(){return probes;},setReady:x=>ready=x};}
test('idle access is revalidated and stale readiness rejects customer work',async()=>{
 const x=setup();await x.h.start();assert.equal(x.probes,1);x.advance(119);await x.h.maintain();assert.equal(x.probes,1);x.advance(1);await x.h.maintain();assert.equal(x.probes,2);x.advance(180);assert.equal(x.h.status().ready,false);await assert.rejects(x.h.lookup({}),/ACCESS_NOT_VERIFIED/);await x.h.maintain();assert.equal(x.h.status().ready,true);
});
test('successful customer work refreshes access proof and probes never overlap lookups',async()=>{
 const x=setup();await x.h.start();let finish;x.c.lookup=()=>new Promise(r=>finish=r);x.advance(119);const job=x.h.lookup({});x.advance(30);await x.h.maintain();assert.equal(x.probes,1);finish({dataComplete:true});await job;assert.equal(x.h.status().accessHealth.verifiedAt,149);x.advance(119);await x.h.maintain();assert.equal(x.probes,1);
});
test('a lookup waits for an in-flight read probe; denial prevents lookup and only bounded rechecks run',async()=>{
 const x=setup();await x.h.start();let finish,calls=0;x.c.current.probeAccess=()=>new Promise((r,j)=>finish=j);x.c.lookup=async()=>{calls++;};x.advance(120);const maintenance=x.h.maintain();await Promise.resolve();await Promise.resolve();const lookup=x.h.lookup({});finish(Object.assign(Error('UPSTREAM_BLOCKED'),{code:'UPSTREAM_BLOCKED'}));await maintenance;await assert.rejects(lookup,/ACCESS_NOT_VERIFIED/);assert.equal(calls,0);assert.equal(x.h.status().ready,false);x.c.current.probeAccess=async()=>{throw Error('must not retry yet');};await x.h.maintain();assert.equal(x.h.lastError,'UPSTREAM_BLOCKED');x.advance(120);x.c.current.probeAccess=async()=>{};await x.h.maintain();assert.equal(x.h.status().ready,true);
});
test('recovery must pass an access probe before readiness is restored',async()=>{
 const x=setup();await x.h.start();x.setReady(false);x.c.maintain=async()=>x.setReady(true);x.c.current.probeAccess=async()=>{throw Error('OREILLY_STORE_MISMATCH');};await x.h.maintain();assert.equal(x.h.status().ready,false);assert.equal(x.h.lastError,'OREILLY_STORE_MISMATCH');
});
test('diagnostics preserve exact denial status while removing vehicle identifiers and response contents',()=>{
 for(const [status,denied]of [[403,true],[429,true],[200,true],[500,false]]){
  const d=responseDiagnostic({path:'/vehicle/plate/SECRET/NC/false',url:'https://host/?token=SECRET',body:{secret:'SECRET'},text:'SECRET',status,denied,retryAfter:'60',ms:137});assert.equal(d.endpoint,'/vehicle/plate/:plate/:state');assert.equal(d.status,status);assert.equal(d.denied,denied);assert.equal(d.retryAfterSeconds,60);assert.ok(!JSON.stringify(d).includes('SECRET'));
 }
});
test('runtime probe is read-only and quarantines unknown cart contents',async()=>{
 const {OreillyRuntime}=require('../lib/retailers/oreilly/runtime.cjs');let count=0;const calls=[];
 const w={currentStoreId:'1801',transport:{request:async path=>{calls.push(path);return{text:'<script>window._ost = '+JSON.stringify({selectedStore:{id:'1801'},cart:{itemCount:count},user:{isLoggedIn:false,isAccountUser:false}})+'</script>'};}}};
 const r=Object.create(OreillyRuntime.prototype);Object.assign(r,{service:{},gate:{},workers:[w],options:{},status:()=>({ready:true})});await r.probeAccess();assert.deepEqual(calls,['/cart']);count=1;await assert.rejects(r.probeAccess(),/CART_COUNT_MISMATCH/);assert.equal(w.cartUnusable,true);assert.deepEqual(calls,['/cart','/cart']);
});
