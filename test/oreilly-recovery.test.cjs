const test=require('node:test'),assert=require('node:assert/strict');
const {OreillyRecovery}=require('../lib/retailers/oreilly/recovery.cjs');
const error=code=>Object.assign(Error(code),{code});
function harness(plans=[],extra={}){
 let clock=0;const browser={connected:true},made=[],options=[];
 const controller=new OreillyRecovery({runtimeOptions:{browser,singleDefaultContext:true,assignments:[{pageId:'retained'}]},cooldownMs:1000,now:()=>clock,runtimeFactory:opts=>{
  options.push(opts);const index=made.length,state={retailer:'oreilly',ready:false,blocked:false,startupBlocked:false,cleanupRequiredSessions:0,sessionPolicySatisfied:true,nativeAccessFailure:null};
  const r={state,service:{pending:null},gate:{active:0,queued:0},disposed:0,status:()=>({...state}),async start(){const result=await plans[index]?.(r);if(result instanceof Error){state.startupBlocked=result.code==='OREILLY_BROWSER_ACCESS_DENIED';throw result;}state.ready=true;},lookup:async input=>input,dispose(){r.disposed++;state.ready=false;state.blocked=true;}};made.push(r);return r;
 },...extra});
 return {controller,browser,made,options,advance:ms=>{clock+=ms;}};
}
test('recovery requires one retained default profile and a bounded attempt configuration',()=>{
 assert.throws(()=>new OreillyRecovery({runtimeOptions:{browser:{}}}),/SINGLE_PROFILE_REQUIRED/);
 for(const options of [{cooldownMs:0},{maxAttempts:4},{maxAttempts:0}])assert.throws(()=>new OreillyRecovery({runtimeOptions:{browser:{},singleDefaultContext:true},...options}),/CONFIG_INVALID/);
});
test('healthy maintenance never reloads or replaces the runtime',async()=>{
 const h=harness();await h.controller.start();h.advance(100000);await h.controller.maintain();assert.equal(h.made.length,1);assert.equal(h.made[0].disposed,0);assert.deepEqual(await h.controller.lookup({component:'battery'}),{component:'battery'});await h.controller.close();assert.equal(h.made[0].disposed,1);assert.equal(h.controller.status().ready,false);
});
test('startup denial waits for cooldown then checks the same browser and assignment again',async()=>{
 const h=harness([()=>error('OREILLY_BROWSER_ACCESS_DENIED')]);assert.equal((await h.controller.start()).ready,false);
 await h.controller.maintain();h.advance(999);await h.controller.maintain();assert.equal(h.made.length,1);h.advance(1);await h.controller.maintain();assert.equal(h.controller.status().ready,true);assert.equal(h.made[0].disposed,1);assert.equal(h.options[1].browser,h.browser);assert.equal(h.options[1].assignments,h.options[0].assignments);assert.equal(h.options[1].initializeBrowser,true);assert.notEqual(h.options[1].startupGate,h.options[0].startupGate);assert.equal(h.controller.status().recovery.recoveries,1);assert.equal(h.controller.status().recovery.firstFailure.code,'OREILLY_BROWSER_ACCESS_DENIED');
});
test('late access denial cannot replace a runtime with outstanding work',async()=>{
 const h=harness();await h.controller.start();Object.assign(h.made[0].state,{ready:false,blocked:true,nativeAccessFailure:{path:'/header/search',status:403}});h.made[0].service.pending={};h.advance(10000);await h.controller.maintain();assert.equal(h.controller.nextAttemptAt,null);h.made[0].service.pending=null;h.made[0].gate.active=1;await h.controller.maintain();assert.equal(h.controller.nextAttemptAt,null);h.made[0].gate.active=0;await h.controller.maintain();h.advance(1000);await h.controller.maintain();assert.equal(h.controller.status().ready,true);assert.deepEqual(h.controller.status().recovery.firstFailure.nativeAccessFailure,{path:'/header/search',status:403});
});
test('dirty carts, extra contexts and disconnected browsers prevent recovery navigation',async()=>{
 for(const condition of ['cart','contexts','browser']){
  const h=harness([()=>error('OREILLY_BROWSER_ACCESS_DENIED')]);await h.controller.start();h.advance(1000);
  if(condition==='cart')h.made[0].state.cleanupRequiredSessions=1;if(condition==='contexts')h.made[0].state.sessionPolicySatisfied=false;if(condition==='browser')h.browser.connected=false;
  await h.controller.maintain();assert.equal(h.made.length,1,condition);assert.equal(h.controller.status().ready,false);
 }
});
test('repeated access denial backs off and stops after three recovery attempts',async()=>{
 const h=harness(Array.from({length:5},()=>()=>error('OREILLY_BROWSER_ACCESS_DENIED')));await h.controller.start();
 for(const delay of [1000,2000,4000]){h.advance(delay-1);const before=h.made.length;await h.controller.maintain();assert.equal(h.made.length,before);h.advance(1);await h.controller.maintain();assert.equal(h.made.length,before+1);}
 assert.equal(h.controller.status().recovery.attempts,3);assert.equal(h.controller.status().recovery.exhausted,true);assert.equal(h.controller.status().recovery.nextAttemptAt,null);h.advance(999999);await h.controller.maintain();assert.equal(h.made.length,4);
});
test('a successful recovery does not reset the lifetime attempt budget',async()=>{
 const h=harness([()=>error('OREILLY_BROWSER_ACCESS_DENIED')]);await h.controller.start();h.advance(1000);await h.controller.maintain();Object.assign(h.made[1].state,{ready:false,blocked:true});await h.controller.maintain();h.advance(1000);await h.controller.maintain();assert.equal(h.controller.status().recovery.attempts,2);assert.equal(h.controller.status().recovery.recoveries,2);
});
test('non-access preparation failure stops recovery rather than looping or clearing carts',async()=>{
 const h=harness([()=>error('OREILLY_BROWSER_ACCESS_DENIED'),()=>error('OREILLY_CART_CLEANUP_REQUIRED')]);await h.controller.start();h.advance(1000);await h.controller.maintain();assert.equal(h.controller.status().recovery.stoppedReason,'OREILLY_CART_CLEANUP_REQUIRED');h.advance(999999);await h.controller.maintain();assert.equal(h.made.length,2);
});
test('concurrent maintenance shares one recovery and rejects lookups until verification finishes',async()=>{
 let release;const h=harness([()=>error('OREILLY_BROWSER_ACCESS_DENIED'),()=>new Promise(r=>{release=r;})]);await h.controller.start();h.advance(1000);const a=h.controller.maintain(),b=h.controller.maintain();assert.equal(h.made.length,2);assert.equal(h.controller.status().ready,false);await assert.rejects(h.controller.lookup({}),/POOL_NOT_READY/);release();await Promise.all([a,b]);assert.equal(h.controller.status().ready,true);
});
test('unrelated not-ready states and closed controllers do not schedule retailer calls',async()=>{
 const h=harness();await h.controller.start();h.made[0].state.ready=false;h.advance(9999);await h.controller.maintain();assert.equal(h.controller.nextAttemptAt,null);await h.controller.close();await h.controller.maintain();assert.equal(h.made.length,1);await assert.rejects(h.controller.start(),/RECOVERY_CLOSED/);
});


test('persistent budget prevents startup navigation and permits recovery after its window opens',async()=>{
 let starts=0,reservations=0;const budget={reserve:now=>{if(now<10000)return false;reservations++;return true;},status:now=>({remaining:now>=10000?1:0,nextAllowedAt:10000})};
 const h=harness([()=>{starts++;},()=>{starts++;}],{recoveryBudget:budget});await h.controller.start();assert.equal(starts,0);assert.equal(h.controller.status().ready,false);h.advance(9999);await h.controller.maintain();assert.equal(starts,0);h.advance(1);await h.controller.maintain();assert.equal(starts,1);assert.equal(reservations,1);assert.equal(h.controller.status().ready,true);
});
test('unreadable persistent budget prevents any startup traffic',async()=>{
 let starts=0;const h=harness([()=>{starts++;}],{recoveryBudget:{reserve(){throw error('OREILLY_RECOVERY_BUDGET_UNAVAILABLE');}}});await h.controller.start();assert.equal(starts,0);assert.equal(h.controller.status().recovery.stoppedReason,'OREILLY_RECOVERY_BUDGET_UNAVAILABLE');
});
