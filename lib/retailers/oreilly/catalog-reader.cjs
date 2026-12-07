const {randomUUID}=require('node:crypto');
const {locationCookieHeader}=require('./store-reader.cjs');
const ORIGIN='https://www.oreillyauto.com',PARAM='_airstrikeCatalogRead';
function failure(code){return Object.assign(Error(code),{code});}
function normalized(url){const u=new URL(url);u.searchParams.sort();return u.href;}
function catalogBase(url){const u=new URL(url);u.searchParams.delete('page');return normalized(u);}
// Read only the category URL already resolved by a normal, validated catalog
// response. Each request keeps native session/security cookies and supplies its
// own public store preferences. Store/vehicle/prices are validated by parseCatalog.
async function createCatalogReader({page,transport,stores,catalogUrl}){
 const base=new URL(catalogUrl,ORIGIN);
 if(base.origin!==ORIGIN||base.hash||base.searchParams.has(PARAM)||!(base.pathname==='/search'||base.pathname.startsWith('/shop/')))throw failure('OREILLY_CATALOG_READ_INVALID');
 const byId=new Map();
 for(const store of stores){const id=String(store.id);if(!/^\d+$/.test(id)||byId.has(id)||!Number.isFinite(store.latitude)||Math.abs(store.latitude)>90||!Number.isFinite(store.longitude)||Math.abs(store.longitude)>180)throw failure('OREILLY_STORE_IDENTITY_INVALID');byId.set(id,{...store,id});}
 const client=await page.createCDPSession(),pending=new Map(),handlers=new Set();let closed=false,before;
 const location=async()=>JSON.stringify((await client.send('Network.getCookies',{urls:[ORIGIN+'/']})).cookies.filter(c=>['selectedStoreId','lat','lng'].includes(c.name)).map(c=>[c.name,c.value]).sort((a,b)=>a[0].localeCompare(b[0])));
 const handler=event=>{
  const job=(async()=>{
   const entry=pending.get(event.request.url);
   if(!entry||event.request.method!=='GET')throw failure('OREILLY_CATALOG_INTERCEPT_INVALID');
   try{
    const entries=Object.entries(event.request.headers),native=entries.find(([name])=>name.toLowerCase()==='cookie');
    const original=native?native[1]:(await client.send('Network.getCookies',{urls:[entry.url]})).cookies.map(c=>c.name+'='+c.value).join('; ');
    await client.send('Fetch.continueRequest',{requestId:event.requestId,headers:[...entries.filter(([name])=>name.toLowerCase()!=='cookie'&&!name.startsWith(':')).map(([name,value])=>({name,value:String(value)})),{name:'Cookie',value:locationCookieHeader(original,entry.store)}]});
   }catch(e){entry.error=failure('OREILLY_CATALOG_INTERCEPT_FAILED');throw e;}
  })().catch(async()=>{try{await client.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'Aborted'});}catch{}});
  handlers.add(job);job.finally(()=>handlers.delete(job));
 };
 client.on('Fetch.requestPaused',handler);
 try{before=await location();await client.send('Fetch.enable',{patterns:[{urlPattern:ORIGIN+base.pathname+'?'+PARAM+'=*',requestStage:'Request'}]});}
 catch(e){client.off('Fetch.requestPaused',handler);await client.detach().catch(()=>{});throw e;}
 return {
  async request(storeId,path){
   if(closed)throw failure('OREILLY_CATALOG_READER_CLOSED');
   const store=byId.get(String(storeId)),input=new URL(path,ORIGIN),pages=input.searchParams.getAll('page');
   if(!store||input.hash||input.searchParams.has(PARAM)||catalogBase(input)!==catalogBase(base)||pages.length>1||pages.some(p=>!/^\d+$/.test(p)||Number(p)<1||Number(p)>100))throw failure('OREILLY_CATALOG_READ_INVALID');
   const url=new URL(input),params=[...url.searchParams],token=randomUUID();url.search='';url.searchParams.set(PARAM,token);for(const [key,value]of params)url.searchParams.append(key,value);
   const entry={store,url:url.href};pending.set(entry.url,entry);
   try{
    const result=await transport.request(entry.url),returned=new URL(result.url);
    if(returned.searchParams.getAll(PARAM).length!==1||returned.searchParams.get(PARAM)!==token)throw failure('OREILLY_CATALOG_REDIRECT_UNVERIFIED');
    returned.searchParams.delete(PARAM);if(normalized(returned)!==normalized(input))throw failure('OREILLY_CATALOG_REDIRECT_UNVERIFIED');
    return {...result,url:returned.href};
   }catch(e){throw entry.error||e;}finally{pending.delete(entry.url);}
  },
  async close(){
   if(closed)return;if(pending.size)throw failure('OREILLY_CATALOG_READER_BUSY');closed=true;await Promise.allSettled([...handlers]);
   try{if(await location()!==before)throw failure('OREILLY_CATALOG_LOCATION_CHANGED');}
   finally{try{await client.send('Fetch.disable');}finally{client.off('Fetch.requestPaused',handler);await client.detach();}}
  }
 };
}
module.exports={createCatalogReader};
