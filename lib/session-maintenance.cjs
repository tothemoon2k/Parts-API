const {normalizeSelectedStore}=require('./normalize-inventory.cjs');
class SessionMaintenance {
 constructor(runtime,{now=Date.now,tickMs=15000,probeAgeMs=300000,probeTimeoutMs=8000,retryBaseMs=30000,retryMaxMs=1800000}={}){
  Object.assign(this,{runtime,now,tickMs,probeAgeMs,probeTimeoutMs,retryBaseMs,retryMaxMs});
  this.failures=0;this.nextRecoveryAt=0;this.probes=0;this.repairs=0;this.busy=false;this.stopped=false;
 }
 status(){return {enabled:!!this.timer,lastTickAt:this.lastTickAt||null,lastProbeAt:this.lastProbeAt||null,probes:this.probes,repairs:this.repairs,consecutiveRepairFailures:this.failures,nextRecoveryAt:this.nextRecoveryAt?new Date(this.nextRecoveryAt).toISOString():null};}
 start(){if(this.timer)return;this.stopped=false;this.timer=setInterval(()=>this.tick().catch(e=>this.runtime.log(JSON.stringify({event:'maintenance_error',code:e.code||e.name}))),this.tickMs);this.timer.unref?.();}
 stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;}
 async tick(){
  this.lastTickAt=new Date(this.now()).toISOString();
  const r=this.runtime;
  if(this.stopped||this.busy||r.stopping||r.lookupActive||r.preparation||r.state==='starting'||!r.browser?.connected)return;
  this.busy=true;
  try{
   if(!r.status().ready){
    if(this.now()<this.nextRecoveryAt)return;
    this.repairs++;
    await r.recover();
    if(r.status().ready){this.failures=0;this.nextRecoveryAt=0;}
    else{
     this.failures++;
     this.nextRecoveryAt=this.now()+Math.min(this.retryMaxMs,this.retryBaseMs*2**Math.min(this.failures-1,16));
    }
    r.log(JSON.stringify({event:'maintenance_recovery',...this.status(),ready:r.status().ready}));
    return;
   }
   this.failures=0;this.nextRecoveryAt=0;
   const worker=[...r.workers].sort((a,b)=>(a.lastVerifiedAt||0)-(b.lastVerifiedAt||0))[0];
   if(!worker||this.now()-(worker.lastVerifiedAt||0)<this.probeAgeMs)return;
   try{
    // Read-only probe. If a lookup arrives while it is in flight, no store,
    // cookie or context is changed. Repairs wait until that lookup finishes.
    const response=await worker.api.request('/ecomm/b2c/browse/v3/skus/price-availability/974026',{label:'continuous-health',timeout:this.probeTimeoutMs,transportRetries:1});
    if(response.status!==200)throw Error('STORE_PROBE_FAILED');
    const checked=normalizeSelectedStore(response.data,{storeNumber:worker.storeNumber,skus:['974026'],observedAt:new Date(this.now()).toISOString()});
    if(checked.missingSkus.length||checked.rows.some(row=>row.status!=='observed'))throw Error('STORE_PROBE_INVALID');
    worker.lastVerifiedAt=this.now();this.lastProbeAt=new Date(this.now()).toISOString();this.probes++;
    r.log(JSON.stringify({event:'session_health',store:worker.storeNumber,healthy:true}));
   }catch(e){
    worker.ready=false;r.state='unavailable';r.failure='STORE_HEALTH_FAILED';
    r.log(JSON.stringify({event:'session_health',store:worker.storeNumber,healthy:false,code:e.code||'STORE_PROBE_FAILED'}));
   }
  }finally{this.busy=false;}
 }
}
module.exports={SessionMaintenance};
