// Bound total retailer concurrency across all contexts, not just per page.
// A denial stops queued work across the pool; there are no automatic retries.
function createRequestGate({concurrency=8}={}){
 if(!Number.isSafeInteger(concurrency)||concurrency<1)throw Error('OREILLY_REQUEST_CONCURRENCY_INVALID');
 let active=0,blocked=false;const queue=[];
 const denied=()=>Object.assign(Error('OREILLY_POOL_BLOCKED'),{code:'OREILLY_POOL_BLOCKED'});
 function pump(){while(!blocked&&active<concurrency&&queue.length){const job=queue.shift();active++;Promise.resolve().then(job.fn).then(job.resolve,job.reject).finally(()=>{active--;pump();});}}
 return {get blocked(){return blocked;},get active(){return active;},get queued(){return queue.length;},
  run(fn){if(blocked)return Promise.reject(denied());return new Promise((resolve,reject)=>{queue.push({fn,resolve,reject});pump();});},
  stop(){blocked=true;for(const job of queue.splice(0))job.reject(denied());}
 };
}
module.exports={createRequestGate};
