const fs = require('node:fs');
const path = require('node:path');
const COMMON = {'sales-channel':'AZRMFWEB','x-requested-by':'MF','accept':'application/json, text/plain, */*'};
const COMMERCE = {...COMMON,'content-type':'application/json;charset=UTF-8','x-price-enabled':'false','isomsqohenabled':'false','useinventoryqohservice':'false','experimentid':'vertex','x-aces-enabled':'true'};
// Multiple helpers may construct clients around the same page. A new helper
// must not accidentally clear an earlier challenge or uncertain transport.
const pageHealth=new WeakMap();
// Runs inside Chrome. Retry only a completed, explicit fetch network failure
// on an opted-in GET. A CDP timeout, abort, HTTP block or mutation is not retried.
async function browserRequest(r,fetchImpl=fetch,now=()=>performance.now()){
  const started=now(),deadline=started+r.timeout,attemptErrors=[];
  const retries=r.method==='GET'&&r.transportRetries===1?1:0;
  for(let attempt=0;attempt<=retries;attempt++){
    const remaining=Math.floor(deadline-now());
    if(remaining<=0)return {error:'Inventory request deadline exceeded',errorName:'TimeoutError',elapsedMs:now()-started,attemptErrors};
    try{
      const res=await fetchImpl(r.url,{method:r.method,headers:r.headers,body:r.body,signal:AbortSignal.timeout(remaining)});
      const text=await res.text();let data;try{data=JSON.parse(text);}catch{data=text;}
      return {status:res.status,data,headers:Object.fromEntries(res.headers),elapsedMs:now()-started,attemptErrors};
    }catch(error){
      attemptErrors.push({name:error.name,message:error.message,elapsedMs:now()-started});
      if(attempt<retries&&error.name==='TypeError'&&error.message==='Failed to fetch'&&now()<deadline)continue;
      return {error:error.message,errorName:error.name,elapsedMs:now()-started,attemptErrors};
    }
  }
}
function client(session) {
  if(!pageHealth.has(session.page))pageHealth.set(session.page,{blocked:false,unavailable:false});
  const health=pageHealth.get(session.page);
  return {
    get blocked(){return health.blocked;},
    get unavailable(){return health.unavailable;},
    async request(url,{method='GET',body,headers=COMMERCE,timeout=15000,label='api',transportRetries=0}={}) {
      if(health.blocked) throw Error('Session blocked; no additional requests scheduled');
      if(health.unavailable) throw Error('Session transport uncertain; no additional requests scheduled');
      headers={...headers};
      if(body===undefined)delete headers['content-type'];
      const request={url,method,headers,body:body===undefined?undefined:JSON.stringify(body),timeout,transportRetries};
      const started=performance.now();
      let response;
      try{response=await session.page.evaluate(browserRequest,request);}catch(error){
        // A CDP timeout does not prove the page's fetch stopped. Quarantine this
        // session rather than switching stores while that request may be pending.
        response={error:error.message,code:'BROWSER_TRANSPORT_FAILED',elapsedMs:performance.now()-started};
      }
      if(response.error)health.unavailable=true;
      if([403,429].includes(response.status)||(typeof response.data==='string'&&/^\s*<(?:!doctype|html)/i.test(response.data))) health.blocked=true;
      const logPath=path.join(session.run.dir,'api-probes.jsonl');
      if(fs.existsSync(logPath)&&fs.statSync(logPath).size>2*1024*1024)fs.renameSync(logPath,logPath+'.previous');
      const record=process.env.PARTS_RAW_CAPTURE==='1'?{request,response}:{method,response:{status:response.status,error:response.error,code:response.code,elapsedMs:response.elapsedMs}};
      fs.appendFileSync(logPath,JSON.stringify({label,at:new Date().toISOString(),...record})+'\n',{mode:0o600});
      return response;
    }
  };
}
module.exports={client,COMMON,COMMERCE,browserRequest};
