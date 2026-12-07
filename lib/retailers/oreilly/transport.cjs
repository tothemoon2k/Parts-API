const ORIGIN='https://www.oreillyauto.com';
const {stateFromHtml,isChallengeContent}=require('./source.cjs');
function failure(code){return Object.assign(Error(code),{code});}
function transportFailure(error){
 const message=String(error?.message||''),name=String(error?.name||'');
 if(/timeout|timed out/i.test(name+' '+message))return 'OREILLY_TRANSPORT_TIMEOUT';
 if(/execution context|cannot find context|target closed|session closed/i.test(message))return 'OREILLY_BROWSER_CONTEXT_LOST';
 return 'OREILLY_TRANSPORT_FAILED';
}
// Each transport owns an isolated, already-prepared browser context. Never copy
// session cookies between stores. No retries on denials during a live lookup.
function createTransport(page,{timeoutMs=8000,onResponse=()=>{},gate}={}){
 let blocked=false;
 async function request(path,body,{form=false}={}){
  if(blocked||gate?.blocked)throw failure('OREILLY_SESSION_UNAVAILABLE');
  const url=new URL(path,ORIGIN);if(url.origin!==ORIGIN)throw failure('OREILLY_URL_INVALID');
  const queuedAtMs=performance.now();
  const execute=async()=>{
  if(blocked||gate?.blocked)throw failure('OREILLY_SESSION_UNAVAILABLE');
  const started=performance.now();
  let result;try{result=await page.evaluate(async({url,body,timeoutMs,form})=>{
   const response=await fetch(url,{method:body===undefined?'GET':'POST',credentials:'same-origin',...(body===undefined?{cache:'no-store'}:{}),
    headers:body===undefined?{}:{'content-type':form?'application/x-www-form-urlencoded; charset=UTF-8':'application/json','x-csrf-token':window._ost?.site?.csrfToken},
    ...(body===undefined?{}:{body:form?new URLSearchParams(body).toString():JSON.stringify(body)}),signal:AbortSignal.timeout(timeoutMs)});
   return {status:response.status,url:response.url,retryAfter:response.headers.get('retry-after'),contentType:response.headers.get('content-type'),text:await response.text()};
  },{url:url.href,body,timeoutMs,form});}catch(error){
   const code=transportFailure(error),finishedAtMs=performance.now();
   await onResponse({path:url.pathname,body,status:null,error:code,queuedAtMs,startedAtMs:started,finishedAtMs,queueMs:started-queuedAtMs,ms:finishedAtMs-started});
   throw failure(code);
  }
  const denied=[403,429].includes(result.status)||isChallengeContent(result.text);
  if(denied){blocked=true;gate?.stop();}
  const finishedAtMs=performance.now();
  await onResponse({path:url.pathname,body,...result,denied,queuedAtMs,startedAtMs:started,finishedAtMs,queueMs:started-queuedAtMs,ms:finishedAtMs-started});
  if(denied)throw failure('UPSTREAM_BLOCKED');
  if(result.status!==200)throw failure('OREILLY_HTTP_'+result.status);
  return result;
  };
  return gate?gate.run(execute):execute();
 }
 return {request,get blocked(){return blocked||!!gate?.blocked;},async json(path,body,options){const r=await request(path,body,options);try{return JSON.parse(r.text)}catch{throw failure('OREILLY_JSON_INVALID');}},
  async selectStore(storeId){await request('/stores/set-store',{storeId:Number(storeId)});const r=await request('/');
   if(String(stateFromHtml(r.text).state.selectedStore.id)!==String(storeId))throw failure('OREILLY_STORE_MISMATCH');}
 };
}
module.exports={createTransport,transportFailure};
