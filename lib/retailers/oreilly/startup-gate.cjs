// Startup is outside customer lookup latency. Bound native initialization across
// pools in this process; inventory reads retain their separate concurrency gate.
// 35 seconds is an experimental spacing, not a published retailer rate limit.
function createStartupGate({intervalMs=35000,now=()=>performance.now(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 if(!Number.isFinite(intervalMs)||intervalMs<0)throw Error('OREILLY_STARTUP_INTERVAL_INVALID');
 let lastStart=-Infinity,tail=Promise.resolve(),blocked=false;
 const denied=()=>Object.assign(Error('OREILLY_STARTUP_BLOCKED'),{code:'OREILLY_STARTUP_BLOCKED'});
 return {
  get blocked(){return blocked;},
  stop(){blocked=true;},
  run(fn){
   const job=tail.then(async()=>{
    if(blocked)throw denied();
    let remaining;
    while((remaining=intervalMs-(now()-lastStart))>0)await sleep(remaining);
    if(blocked)throw denied();
    lastStart=now();
    try{return await fn();}catch(error){
     if(error.code==='OREILLY_BROWSER_ACCESS_DENIED')blocked=true;
     throw error;
    }
   });
   tail=job.catch(()=>{});
   return job;
  }
 };
}
const startupGate=createStartupGate();
module.exports={createStartupGate,startupGate};
