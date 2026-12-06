const test=require('node:test'),assert=require('node:assert/strict');
const {withinDeadline}=require('./deadline.cjs');
test('an unresponsive provider cannot hold the lookup open indefinitely',async()=>{
  const controller=new AbortController(),started=performance.now();
  await assert.rejects(withinDeadline(new Promise(()=>{}),{deadline:started+30,controller}),{code:'DEADLINE_EXCEEDED'});
  assert.equal(controller.signal.aborted,true);assert.ok(performance.now()-started<1000);
});
test('successful provider returns without aborting other work',async()=>{
  const controller=new AbortController();assert.equal(await withinDeadline(Promise.resolve('ok'),{deadline:performance.now()+1000,controller}),'ok');assert.equal(controller.signal.aborted,false);
});
