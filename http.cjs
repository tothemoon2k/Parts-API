const http=require('node:http'),crypto=require('node:crypto');
const {normalizeLookupInput}=require('./lib/lookup-input.cjs');
const {lookupKey}=require('./lib/lookup-key.cjs');
const {normalizeCustomerInput,customerResponse}=require('./lib/customer-response.cjs');
function createServer({runtime,retailers={},token,log=console.log,tls,customerOnly=false}){
 if(typeof token!=='string'||token.length<32)throw Error('A private API token of at least 32 characters is required');
 const digest=value=>crypto.createHash('sha256').update(value).digest();const expected=digest('Bearer '+token);
 let pending;
 const send=(res,status,body)=>{
  if(res.customerRequestId&&typeof body.error==='string')body={requestId:res.customerRequestId,error:{code:body.error,message:body.message||body.error},...(body.retryAfterSeconds?{retryAfterSeconds:body.retryAfterSeconds}:{})};
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store',...(res.customerRequestId?{'x-request-id':res.customerRequestId}:{}),...(status===429?{'retry-after':'10'}:{})});res.end(JSON.stringify(body));
 };
 const serve=tls?handler=>require('node:https').createServer(tls,handler):handler=>http.createServer(handler);
 return serve(async(req,res)=>{
  if(customerOnly&&(req.url!=='/v1/parts/search'||req.method!=='POST'))return send(res,404,{error:'NOT_FOUND'});
  const customer=req.url==='/v1/parts/search';
  if(customer)res.customerRequestId=crypto.randomUUID();
  if(req.url==='/healthz'&&req.method==='GET')return send(res,200,{alive:true});
  if(!crypto.timingSafeEqual(digest(req.headers.authorization||''),expected))return send(res,401,{error:'UNAUTHORIZED'});
  if(req.url==='/readyz'&&req.method==='GET'){const status=runtime.status();return send(res,status.ready?200:503,status);}
  if(req.url==='/v1/pool/prepare'&&req.method==='POST'){
   if(pending)return send(res,409,{error:'LOOKUP_BUSY'});
   if(!runtime.browser||runtime.stopping)return send(res,503,{error:'BROWSER_NOT_READY'});
   runtime.fillPool().catch(e=>log(JSON.stringify({event:'preparation_failed',error:e.message})));
   return send(res,202,runtime.status());
  }
  if((req.url!=='/v1/lookup'&&!customer)||req.method!=='POST')return send(res,404,{error:'NOT_FOUND'});
  try{
   let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>2048)return send(res,413,{error:'BODY_TOO_LARGE'});}
   let input;try{input=JSON.parse(body);}catch{return send(res,400,{error:'INVALID_JSON'});}
   let normalized;try{normalized=(customer?normalizeCustomerInput:normalizeLookupInput)(input);}catch(e){return send(res,400,{error:'INVALID_INPUT',...(customer?{message:e.message}:{})});}
   const selectedRuntime=customer&&normalized.retailer?retailers[normalized.retailer]:runtime;
   if(!selectedRuntime||!selectedRuntime.status().ready)return send(res,503,{error:'POOL_NOT_READY'});
   const key=lookupKey(normalized);
   if(pending&&pending.key!==key)return send(res,429,{error:'LOOKUP_BUSY',retryAfterSeconds:10});
   if(!pending){
    const entry={key};pending=entry;
    entry.task=Promise.resolve().then(()=>selectedRuntime.lookup(normalized)).finally(()=>{if(pending===entry)pending=null;});
   }
   const result=await pending.task;
   log(JSON.stringify({event:'lookup_complete',totalMs:result.timing.totalMs,dataComplete:result.dataComplete===true,errors:result.errors.map(e=>e.code)}));
   const serialize=normalized.retailer==='oreilly'?require('./lib/retailers/oreilly/customer-response.cjs').customerResponse:customerResponse;
   const bodyResult=customer?serialize(result,{requestId:res.customerRequestId,input:normalized}):result;
   const status=bodyResult.dataComplete?200:result.errors.some(e=>e.code==='DEADLINE_EXCEEDED')?504:customer&&result.errors.some(e=>['COMPONENT_AMBIGUOUS','VEHICLE_AMBIGUOUS','VEHICLE_MISMATCH'].includes(e.code))?422:503;
   return send(res,status,bodyResult);
  }catch(e){log(JSON.stringify({event:'request_failed',error:e.message}));return send(res,503,{error:'LOOKUP_UNAVAILABLE'});}
 });
}
module.exports={createServer};
