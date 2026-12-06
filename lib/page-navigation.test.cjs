const test=require('node:test'),assert=require('node:assert/strict');
const {navigateForReadiness}=require('./page-navigation.cjs');
const target='https://www.autozone.com/';
const timeout=()=>Object.assign(Error('Navigation timeout'),{name:'TimeoutError'});
test('a lifecycle timeout on the intended document still requires readiness',async()=>{
 let checked=false;
 await navigateForReadiness({goto:async()=>{throw timeout();},url:()=>target},target,async()=>{checked=true;});
 assert.equal(checked,true);
 await assert.rejects(navigateForReadiness({goto:async()=>{throw timeout();},url:()=>target},target,async()=>{throw Error('PAGE_READINESS_TIMEOUT');}),/PAGE_READINESS_TIMEOUT/);
});
test('a stale document or a network failure cannot be accepted as navigation',async()=>{
 for(const [error,url] of [[timeout(),'about:blank'],[Error('net::ERR_PROXY_CONNECTION_FAILED'),target]]){
  let checked=false;
  await assert.rejects(navigateForReadiness({goto:async()=>{throw error;},url:()=>url},target,async()=>{checked=true;}),e=>e===error);
  assert.equal(checked,false);
 }
});
test('successful navigation also verifies application readiness',async()=>{
 let checked=false;
 await navigateForReadiness({goto:async()=>{}},target,async()=>{checked=true;});
 assert.equal(checked,true);
});
