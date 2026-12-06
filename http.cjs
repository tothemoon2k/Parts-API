const http=require('node:http'),crypto=require('node:crypto');
function createServer({runtime,token,log=console.log}){
 if(typeof token!=='string'||token.length<32)throw Error('A private API token of at least 32 characters is required');
 const digest=value=>crypto.createHash('sha256').update(value).digest();const expected=digest('Bearer '+token);
 let pending;
 const send=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));};
 return http.createServer(async(req,res)=>{
  if(req.url==='/healthz'&&req.method==='GET')return send(res,200,{alive:true});
  if(!crypto.timingSafeEqual(digest(req.headers.authorization||''),expected))return send(res,401,{error:'UNAUTHORIZED'});
  if(req.url==='/readyz'&&req.method==='GET'){const status=runtime.status();return send(res,status.ready?200:503,status);}
  if(req.url==='/v1/pool/prepare'&&req.method==='POST'){
   if(pending)return send(res,409,{error:'LOOKUP_BUSY'});
   if(!runtime.browser||runtime.stopping)return send(res,503,{error:'BROWSER_NOT_READY'});
   runtime.fillPool().catch(e=>log(JSON.stringify({event:'preparation_failed',error:e.message})));
   return send(res,202,runtime.status());
  }
  if(req.url!=='/v1/lookup'||req.method!=='POST')return send(res,404,{error:'NOT_FOUND'});
  try{
   let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>2048)return send(res,413,{error:'BODY_TOO_LARGE'});}
   let input;try{input=JSON.parse(body);}catch{return send(res,400,{error:'INVALID_JSON'});}
   if(!input||typeof input!=='object'||typeof input.plate!=='string'||typeof input.state!=='string'||typeof input.component!=='string')return send(res,400,{error:'INVALID_INPUT'});
   const normalized={plate:input.plate.replace(/[-\s]/g,'').toUpperCase(),state:input.state.trim().toUpperCase(),component:input.component.trim().toLowerCase()};
   if(!/^[A-Z0-9]{1,10}$/.test(normalized.plate)||!/^[A-Z]{2}$/.test(normalized.state)||!normalized.component||normalized.component.length>100)return send(res,400,{error:'INVALID_INPUT'});
   if(!runtime.status().ready)return send(res,503,{error:'POOL_NOT_READY'});
   const key=JSON.stringify(normalized);
   if(pending&&pending.key!==key)return send(res,429,{error:'LOOKUP_BUSY',retryAfterSeconds:10});
   if(!pending){
    const entry={key};pending=entry;
    entry.task=Promise.resolve().then(()=>runtime.lookup(normalized)).finally(()=>{if(pending===entry)pending=null;});
   }
   const result=await pending.task;
   log(JSON.stringify({event:'lookup_complete',totalMs:result.timing.totalMs,dataComplete:result.dataComplete===true,errors:result.errors.map(e=>e.code)}));
   return send(res,result.dataComplete?200:result.errors.some(e=>e.code==='DEADLINE_EXCEEDED')?504:503,result);
  }catch(e){log(JSON.stringify({event:'request_failed',error:e.message}));return send(res,503,{error:'LOOKUP_UNAVAILABLE'});}
 });
}
module.exports={createServer};
