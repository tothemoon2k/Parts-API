const {OreillyRuntime}=require('./runtime.cjs');
const {responseDiagnostic}=require('./diagnostics.cjs');
const {createStartupGate}=require('./startup-gate.cjs');
const ACCESS_ERRORS=new Set(['UPSTREAM_BLOCKED','OREILLY_BROWSER_ACCESS_DENIED','OREILLY_POOL_BLOCKED','OREILLY_STARTUP_BLOCKED']);
function fail(code){return Object.assign(Error(code),{code});}
// Bounded recovery of our stopped runtime. Keep the SAME browser/profile;
// never rotate identities, solve challenges, or retry a customer cart mutation.
// Cooldown is a conservative experiment, not a known retailer rate limit.
class OreillyRecovery {
 constructor({runtimeOptions,cooldownMs=300000,maxAttempts=3,recoveryBudget=null,now=()=>Date.now(),runtimeFactory=options=>new OreillyRuntime(options)}={}){
  if(!runtimeOptions?.browser||runtimeOptions.singleDefaultContext!==true)throw fail('OREILLY_RECOVERY_SINGLE_PROFILE_REQUIRED');
  if(!Number.isFinite(cooldownMs)||cooldownMs<1000||!Number.isSafeInteger(maxAttempts)||maxAttempts<1||maxAttempts>3)throw fail('OREILLY_RECOVERY_CONFIG_INVALID');
  this.options={...runtimeOptions,initializeBrowser:true};this.cooldownMs=cooldownMs;this.maxAttempts=maxAttempts;this.now=now;this.factory=runtimeFactory;
  this.budget=recoveryBudget;this.consecutiveFailures=0;this.current=null;this.job=null;this.closed=false;this.attempts=0;this.nextAttemptAt=null;this.lastError=null;this.firstFailure=null;this.recoveries=0;this.stoppedReason=null;
 }
 makeRuntime(){return this.factory({...this.options,startupGate:createStartupGate({intervalMs:35000})});}
 busy(){return !!this.current?.service?.pending||!!this.current?.gate?.active||!!this.current?.gate?.queued;}
 captureFailure(error){
  const code=error?.code||error?.message;this.lastError=/^[A-Z][A-Z0-9_]*$/.test(code||'')?code:'OREILLY_RECOVERY_FAILED';
  const state=this.current?.status();this.firstFailure??={code:this.lastError,nativeAccessFailure:state?.nativeAccessFailure??null,startupResponses:error?.diagnostics?.observations?.map(responseDiagnostic)??null,at:this.now()};
 }
 async start(){
  if(this.closed)throw fail('OREILLY_RECOVERY_CLOSED');
  if(this.current||this.job)throw fail('OREILLY_RECOVERY_ALREADY_STARTED');
  this.current=this.makeRuntime();
  if(this.budget){try{if(!this.budget.reserve(this.now())){this.lastError='OREILLY_STARTUP_BLOCKED';this.nextAttemptAt=this.budget.status(this.now()).nextAllowedAt;return this.status();}}catch(error){this.captureFailure(error);this.stoppedReason=this.lastError;return this.status();}}
  const job=(async()=>{try{await this.current.start();}catch(error){this.captureFailure(error);if(!ACCESS_ERRORS.has(error.code||error.message)){this.stoppedReason=this.lastError;throw error;}this.nextAttemptAt=this.now()+this.cooldownMs;}})();
  this.job=job;try{await job;}finally{this.job=null;}return this.status();
 }
 status(){
  const state=this.current?.status()||{retailer:'oreilly',ready:false};
  return {...state,ready:!this.closed&&!this.job&&state.ready===true,recovery:{attempts:this.attempts,maxAttempts:this.maxAttempts,recoveries:this.recoveries,nextAttemptAt:this.nextAttemptAt,inProgress:!!this.job,exhausted:!this.budget&&!this.job&&this.attempts>=this.maxAttempts&&!state.ready,budgetPersistent:!!this.budget,stoppedReason:this.stoppedReason,closed:this.closed,lastError:this.lastError,firstFailure:this.firstFailure}};
 }
 lookup(input){if(!this.status().ready)return Promise.reject(fail('OREILLY_POOL_NOT_READY'));return this.current.lookup(input);}
 async maintain(){
  if(this.closed||this.stoppedReason)return this.status();if(this.job){await this.job;return this.status();}
  const state=this.current?.status();if(!state||state.ready)return this.status();
  // No browser recreation or ambiguous cart cleanup. Outstanding work must
  // drain, and an unusable cart requires separate reconciliation.
  if(!this.options.browser.connected||!state.sessionPolicySatisfied||state.cleanupRequiredSessions||this.busy())return this.status();
  if(!state.blocked&&!state.startupBlocked&&!ACCESS_ERRORS.has(this.lastError))return this.status();
  if(!this.budget&&this.attempts>=this.maxAttempts)return this.status();
  if(this.budget){try{const budget=this.budget.status(this.now());if(!budget.remaining){this.nextAttemptAt=Math.max(this.nextAttemptAt||0,budget.nextAllowedAt);return this.status();}}catch(error){this.captureFailure(error);this.stoppedReason=this.lastError;return this.status();}}
  if(this.nextAttemptAt===null){this.captureFailure(fail('UPSTREAM_BLOCKED'));this.nextAttemptAt=this.now()+this.cooldownMs;return this.status();}
  if(this.now()<this.nextAttemptAt)return this.status();
  const job=(async()=>{
   if(this.budget){try{if(!this.budget.reserve(this.now()))return;}catch(error){this.captureFailure(error);this.stoppedReason=this.lastError;return;}}
   this.attempts++;this.nextAttemptAt=null;
   try{this.current.dispose();this.current=this.makeRuntime();await this.current.start();this.recoveries++;this.consecutiveFailures=0;this.lastError=null;}
   catch(error){this.captureFailure(error);if(ACCESS_ERRORS.has(error.code||error.message)){this.consecutiveFailures++;if(this.budget||this.attempts<this.maxAttempts)this.nextAttemptAt=this.now()+Math.min(1800000,this.cooldownMs*2**Math.min(this.consecutiveFailures,6));}else this.stoppedReason=this.lastError;}
  })();
  this.job=job;try{await job;}finally{this.job=null;}return this.status();
 }
 async close(){this.closed=true;if(this.job)await this.job;if(this.busy())throw fail('OREILLY_LOOKUP_BUSY');this.current?.dispose();}
}
module.exports={OreillyRecovery};
