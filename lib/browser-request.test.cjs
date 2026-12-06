const test=require('node:test'),assert=require('node:assert/strict');
const {browserRequest}=require('./autozone-api.cjs');
const request={url:'/inventory',method:'GET',headers:{},timeout:1000,transportRetries:1};
const response=status=>({status,headers:new Map(),text:async()=>JSON.stringify({ok:true})});
test('one completed GET network failure can recover within its original budget',async()=>{
 let calls=0,clock=0;
 const result=await browserRequest(request,async()=>{calls++;clock+=100;if(calls===1)throw new TypeError('Failed to fetch');return response(200);},()=>clock);
 assert.equal(calls,2);assert.equal(result.status,200);assert.equal(result.attemptErrors.length,1);assert.equal(result.elapsedMs,200);
});
test('two failed attempts stop and retain both failures',async()=>{
 let calls=0;
 const result=await browserRequest(request,async()=>{calls++;throw new TypeError('Failed to fetch');});
 assert.equal(calls,2);assert.equal(result.error,'Failed to fetch');assert.equal(result.attemptErrors.length,2);
});
test('mutations, unconfigured GETs, aborts and retailer responses are never retried',async()=>{
 for(const r of [{...request,method:'POST'},{...request,transportRetries:0}]){
  let calls=0;await browserRequest(r,async()=>{calls++;throw new TypeError('Failed to fetch');});assert.equal(calls,1);
 }
 for(const name of ['AbortError','TimeoutError']){
  let calls=0;await browserRequest(request,async()=>{calls++;throw Object.assign(Error('Failed to fetch'),{name});});assert.equal(calls,1);
 }
 for(const status of [403,429,502]){
  let calls=0;const result=await browserRequest(request,async()=>{calls++;return response(status);});assert.equal(calls,1);assert.equal(result.status,status);
 }
});
test('retry cannot start after the original deadline',async()=>{
 let calls=0,clock=0;
 const result=await browserRequest(request,async()=>{calls++;clock=1001;throw new TypeError('Failed to fetch');},()=>clock);
 assert.equal(calls,1);assert.equal(result.error,'Failed to fetch');
});
