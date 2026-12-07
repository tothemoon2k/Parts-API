const {randomUUID}=require('node:crypto');
const {phoneIdentity}=require('./cart-fragment.cjs');
const ORIGIN='https://www.oreillyauto.com',PARAM='_airstrikeStoreRead';
const PATHS=new Map([['/cart/cartMainProducts','GET'],['/product/pricing-availability/v2','POST']]);
function failure(code){return Object.assign(Error(code),{code});}
function locationCookieHeader(original,store){
 // Preserve authentication, session and browser-verification cookies verbatim.
 // Only the three public store-location values differ for this read.
 const names=new Set(['selectedStoreId','lat','lng']);
 const retained=String(original||'').split(/;\s*/).filter(pair=>pair&&!names.has(pair.slice(0,pair.indexOf('='))));
 return [...retained,'selectedStoreId='+store.id,'lat='+store.latitude,'lng='+store.longitude].join('; ');
}
async function createStoreReader({page,transport,stores}){
 const byId=new Map(),phones=new Set();
 for(const store of stores){const id=String(store.id),phone=phoneIdentity(store.phone);
  if(!/^\d+$/.test(id)||byId.has(id)||!phone||phones.has(phone)||!Number.isFinite(store.latitude)||Math.abs(store.latitude)>90||!Number.isFinite(store.longitude)||Math.abs(store.longitude)>180)throw failure('OREILLY_STORE_IDENTITY_INVALID');
  phones.add(phone);byId.set(id,{...store,id});
 }
 const client=await page.createCDPSession(),pending=new Map(),handlers=new Set();let closed=false;
 const handler=event=>{
  const job=(async()=>{
   const url=new URL(event.request.url),token=url.searchParams.get(PARAM),entry=pending.get(token);
   if(!entry||url.origin!==ORIGIN||entry.url!==event.request.url||entry.method!==event.request.method)throw failure('OREILLY_STORE_READ_INTERCEPT_INVALID');
   try{
    const entries=Object.entries(event.request.headers),native=entries.find(([name])=>name.toLowerCase()==='cookie');
    const original=native?native[1]:(await client.send('Network.getCookies',{urls:[event.request.url]})).cookies.map(c=>c.name+'='+c.value).join('; ');
    await client.send('Fetch.continueRequest',{requestId:event.requestId,headers:[...entries.filter(([name])=>name.toLowerCase()!=='cookie'&&!name.startsWith(':')).map(([name,value])=>({name,value:String(value)})),{name:'Cookie',value:locationCookieHeader(original,entry.store)}]});
   }catch(e){entry.error=failure('OREILLY_STORE_READ_INTERCEPT_FAILED');throw e;}
  })().catch(async()=>{try{await client.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'Aborted'});}catch{}});
  handlers.add(job);job.finally(()=>handlers.delete(job));
 };
 client.on('Fetch.requestPaused',handler);
 try{await client.send('Fetch.enable',{patterns:[...PATHS.keys()].map(path=>({urlPattern:ORIGIN+path+'?'+PARAM+'=*',requestStage:'Request'}))});}catch(e){client.off('Fetch.requestPaused',handler);await client.detach().catch(()=>{});throw e;}
 const reader={
  async request(storeId,path,body){
   if(closed)throw failure('OREILLY_STORE_READER_CLOSED');const store=byId.get(String(storeId)),url=new URL(path,ORIGIN),method=body===undefined?'GET':'POST';
   if(!store||url.origin!==ORIGIN||url.search||url.hash||PATHS.get(url.pathname)!==method)throw failure('OREILLY_STORE_READ_INVALID');
   const token=randomUUID();url.searchParams.set(PARAM,token);const entry={store,url:url.href,method};pending.set(token,entry);
   try{return await transport.request(url.href,body);}catch(e){throw entry.error||e;}finally{pending.delete(token);}
  },
  async json(storeId,path,body){const r=await reader.request(storeId,path,body);try{return JSON.parse(r.text);}catch{throw failure('OREILLY_JSON_INVALID');}},
  async close(){if(closed)return;if(pending.size)throw failure('OREILLY_STORE_READER_BUSY');closed=true;await Promise.allSettled([...handlers]);try{await client.send('Fetch.disable');}finally{client.off('Fetch.requestPaused',handler);await client.detach();}}
 };
 return reader;
}
module.exports={createStoreReader,locationCookieHeader};
