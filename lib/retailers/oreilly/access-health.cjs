function fail(){return Object.assign(Error('OREILLY_ACCESS_NOT_VERIFIED'),{code:'OREILLY_ACCESS_NOT_VERIFIED'});}
// Fresh proof of retailer access, independent of browser/process liveness.
class AccessHealth{
 constructor(controller,{now=()=>Date.now(),intervalMs=120000,maxAgeMs=180000,log=()=>{}}={}){
  if(intervalMs<=0||maxAgeMs<=intervalMs)throw Error('OREILLY_HEALTH_CONFIG_INVALID');
  Object.assign(this,{controller,now,intervalMs,maxAgeMs,log});this.verifiedAt=null;this.lastAttemptAt=null;this.lastError=null;this.job=null;this.active=0;
 }
 status(){const state=this.controller.status(),fresh=this.verifiedAt!==null&&this.now()-this.verifiedAt<this.maxAgeMs;return {...state,ready:state.ready&&fresh&&!this.lastError,accessHealth:{verifiedAt:this.verifiedAt,lastAttemptAt:this.lastAttemptAt,maxAgeMs:this.maxAgeMs,intervalMs:this.intervalMs,fresh,inProgress:!!this.job,lastError:this.lastError}};}
 async probe(){
  if(this.job)return this.job;if(this.active)return;
  this.lastAttemptAt=this.now();
  const job=Promise.resolve().then(()=>this.controller.current.probeAccess()).then(()=>{this.verifiedAt=this.now();this.lastError=null;this.log({event:'oreilly_access_probe',ok:true,verifiedAt:this.verifiedAt});},error=>{this.lastError=/^[A-Z][A-Z0-9_]+$/.test(error.code||error.message)?error.code||error.message:'OREILLY_PROBE_FAILED';this.log({event:'oreilly_access_probe',ok:false,code:this.lastError});});
  this.job=job;try{await job;}finally{this.job=null;}
 }
 async start(){await this.controller.start();if(this.controller.status().ready)await this.probe();return this.status();}
 async lookup(input){
  this.active++;
  try{if(this.job)await this.job;if(!this.status().ready)throw fail();const result=await this.controller.lookup(input);if(result.dataComplete===true){this.verifiedAt=this.now();this.lastError=null;}return result;}finally{this.active--;}
 }
 async maintain(){
  if(this.active)return this.status();if(this.job){await this.job;return this.status();}
  const wasReady=this.controller.status().ready;
  await this.controller.maintain();
  if(this.controller.status().ready&&(!wasReady||this.lastAttemptAt===null||(this.now()-(this.lastError?this.lastAttemptAt:this.verifiedAt))>=this.intervalMs))await this.probe();
  return this.status();
 }
 async close(){if(this.job)await this.job;await this.controller.close();}
}
module.exports={AccessHealth};
