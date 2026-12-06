const test=require('node:test'),assert=require('node:assert/strict');
const {createCatalogTransport}=require('./catalog-transport.cjs');
test('direct catalog transport uses its own agent without changing global dispatch',async()=>{
 let instance,closed=false;class Agent{constructor(options){assert.equal(options.connections,18);instance=this;}async close(){closed=true;}}
 const signal=new AbortController().signal;let calls=0;
 const transport=createCatalogTransport({network:'direct',Agent,fetchImpl:async(url,options)=>{calls++;assert.equal(options.dispatcher,instance);assert.equal(options.signal,signal);assert.equal(options.headers.accept,'application/json');return {status:200};}});
 await transport.fetchImpl('https://external-api.autozone.com/catalog',{headers:{accept:'application/json'},signal});
 assert.equal(calls,1);assert.throws(()=>transport.fetchImpl('https://www.autozone.com/inventory',{}),/CATALOG_ORIGIN_INVALID/);
 await transport.close();assert.equal(closed,true);
});
test('proxy mode preserves the configured global transport; invalid modes fail',async()=>{
 const send=()=>{};const transport=createCatalogTransport({network:'proxy',fetchImpl:send});assert.equal(transport.fetchImpl,send);await transport.close();
 assert.throws(()=>createCatalogTransport({network:'automatic'}),/CATALOG_NETWORK_INVALID/);
});
