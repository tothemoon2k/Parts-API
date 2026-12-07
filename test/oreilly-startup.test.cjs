const test=require('node:test'),assert=require('node:assert/strict');
const{createStartupGate}=require('../lib/retailers/oreilly/startup-gate.cjs');
function clock(intervalMs=35000){let time=0;const waits=[];return{gate:createStartupGate({intervalMs,now:()=>time,sleep:async ms=>{waits.push(ms);time+=ms;}}),now:()=>time,advance:ms=>{time+=ms;},waits};}
test('concurrent startup callers are serialized and start at least 35 seconds apart',async()=>{
 const c=clock(),starts=[];let active=0,peak=0;
 await Promise.all(Array.from({length:3},()=>c.gate.run(async()=>{starts.push(c.now());peak=Math.max(peak,++active);await Promise.resolve();c.advance(4000);active--;})));
 assert.deepEqual(starts,[0,35000,70000]);assert.equal(peak,1);assert.deepEqual(c.waits,[31000,31000]);
});
test('slow native startup is not followed by an unnecessary extra cooldown',async()=>{
 const c=clock();await c.gate.run(async()=>c.advance(40000));await c.gate.run(async()=>{});assert.deepEqual(c.waits,[]);
});
test('hard denial cancels queued startups and remains latched for subsequent callers',async()=>{
 const c=clock();let calls=0;const error=Object.assign(Error('denied'),{code:'OREILLY_BROWSER_ACCESS_DENIED'});
 const results=await Promise.allSettled([c.gate.run(async()=>{calls++;throw error;}),c.gate.run(async()=>{calls++;})]);
 assert.equal(results[0].reason,error);assert.equal(results[1].reason.code,'OREILLY_STARTUP_BLOCKED');assert.equal(c.gate.blocked,true);assert.equal(calls,1);
 await assert.rejects(c.gate.run(async()=>{calls++;}),/STARTUP_BLOCKED/);assert.equal(calls,1);
});
test('a transport failure preserves startup spacing without inventing an HTTP denial',async()=>{
 const c=clock();await assert.rejects(c.gate.run(async()=>{throw Error('network');}),/network/);assert.equal(c.gate.blocked,false);
 await c.gate.run(async()=>assert.equal(c.now(),35000));
});
test('invalid startup spacing fails configuration',()=>{
 for(const intervalMs of [-1,NaN,Infinity,'35000'])assert.throws(()=>createStartupGate({intervalMs}),/INTERVAL_INVALID/);
});
