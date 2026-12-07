const test=require('node:test'),assert=require('node:assert/strict');
const {createServer}=require('../http.cjs');
const token='test-token-'.repeat(4),input={plate:'DEMO123',state:'NC',component:'alternator'};
async function fixture(t,runtime){const server=createServer({runtime,token,log:()=>{}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;return (route,options={})=>fetch(base+route,{...options,headers:{authorization:'Bearer '+token,...options.headers}});}
const result={dataComplete:true,timing:{totalMs:10},errors:[]};


test('singular/plural AutoZone requests share one lookup and retain each caller query',async t=>{
 let release,entered,calls=0;const started=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const request=await fixture(t,{status:()=>({ready:true}),lookup:async input=>{calls++;entered();await wait;return {...result,parts:[],stores:[{storeNumber:'1'}],storeCoverage:{expectedStoreIds:['1']},catalog:{complete:true,groups:[{id:'g'}],stores:[{storeNumber:'1',partGroupId:'g'}]},inventory:[],componentQuery:[{id:'component-1',original:input.component,category:{name:'Valve Cover Gaskets'}}]};}});
 const a=request('/v1/parts/search',{method:'POST',body:JSON.stringify({...input,component:'valve cover gasket'})});await started;
 const b=request('/v1/parts/search',{method:'POST',body:JSON.stringify({...input,component:'valve cover gaskets'})});
 // A genuinely different component must still receive backpressure.
 const other=await request('/v1/parts/search',{method:'POST',body:JSON.stringify({...input,component:'intake manifold gasket'})});assert.equal(other.status,429);release();
 const responses=await Promise.all([a,b]);assert.deepEqual(responses.map(r=>r.status),[200,200]);assert.equal(calls,1);
 const bodies=await Promise.all(responses.map(r=>r.json()));assert.deepEqual(bodies.map(b=>b.componentQuery[0].original),['valve cover gasket','valve cover gaskets']);assert.notEqual(bodies[0].requestId,bodies[1].requestId);
});

test('lookup coalescing retains vehicle, position, quantity and retailer boundaries',()=>{
 const {lookupKey}=require('../lib/lookup-key.cjs');const base={...input,component:'valve cover gasket'};assert.equal(lookupKey(base),lookupKey({...base,component:'valve cover gaskets'}));
 for(const changed of [{plate:'OTHER'}, {component:'rear valve cover gasket'}, {component:'set of 2 valve cover gaskets'}, {retailer:'oreilly',quantity:1}])assert.notEqual(lookupKey(base),lookupKey({...base,...changed}));
});
