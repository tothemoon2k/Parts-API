function createCatalogTransport({network=process.env.PARTS_CATALOG_NETWORK||'proxy',Agent,fetchImpl}={}){
 if(!['direct','proxy'].includes(network))throw Error('CATALOG_NETWORK_INVALID');
 if(network==='proxy')return {network,fetchImpl:fetchImpl||globalThis.fetch,close:async()=>{}};
 const undici=require('undici');
 const agent=new (Agent||undici.Agent)({connections:18}),send=fetchImpl||undici.fetch;
 return {network,fetchImpl:(url,options)=>{
  if(new URL(url).origin!=='https://external-api.autozone.com')throw Error('CATALOG_ORIGIN_INVALID');
  return send(url,{...options,dispatcher:agent});
 },close:()=>agent.close()};
}
module.exports={createCatalogTransport};
