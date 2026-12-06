const fs=require('node:fs');
const {isIP}=require('node:net');
const {Server}=require('proxy-chain');
const {ProxyAgent}=require('undici');
const {attachDiagnostics}=require('./proxy-diagnostics.cjs');
const {attachIdleTunnelCleanup}=require('./proxy-lifecycle.cjs');
class StoreRoutes{
 constructor({file,storeIds,allowSharedRoutes=false,makeProxy=options=>new Server(options),makeAgent=url=>new ProxyAgent(url)}){Object.assign(this,{file,allowSharedRoutes,storeIds:new Set(storeIds.map(String)),makeProxy,makeAgent});this.routes=new Map();}
 async get(storeNumber){
  const id=String(storeNumber);if(!this.storeIds.has(id))throw Error('STORE_ROUTE_UNKNOWN_STORE');
  let upstream;try{const config=JSON.parse(fs.readFileSync(this.file));upstream=config[id];const u=new URL(upstream);if(u.protocol!=='http:'||!u.hostname)throw Error();}catch{throw Error('STORE_ROUTE_CONFIGURATION_INVALID');}
  const old=this.routes.get(id);if(old?.upstream===upstream)return old;
  if(old){await old.agent.close();await old.proxy.close(true);this.routes.delete(id);}
  const proxy=this.makeProxy({host:'127.0.0.1',port:0,prepareRequestFunction:({request}={})=>({upstreamProxyUrl:upstream,customTag:{targetHost:request?.method==='CONNECT'?request.url.split(':')[0]:request?new URL(request.url).hostname:undefined}})});
  const diagnostics=attachDiagnostics(proxy);
  const tunnels=attachIdleTunnelCleanup(proxy);
  await proxy.listen();const localURL='http://127.0.0.1:'+proxy.port;
  const route={upstream,localURL,proxy,diagnostics,tunnels,agent:this.makeAgent(localURL)};this.routes.set(id,route);return route;
 }
 async close(){await Promise.all([...this.routes.values()].map(async r=>{await r.agent.close();await r.proxy.close(true);}));this.routes.clear();}
 assignEgress(storeNumber,ip){
  const id=String(storeNumber),route=this.routes.get(id);
  if(!route||typeof ip!=='string'||!isIP(ip))throw Error('STORE_EGRESS_INVALID');
  if(route.egressIp&&route.egressIp!==ip)throw Error('STORE_EGRESS_CHANGED');
  for(const [other,r] of this.routes){
   if(other===id||!r.egressIp)continue;
   const grouped=this.allowSharedRoutes&&r.upstream===route.upstream;
   if(grouped&&r.egressIp!==ip)throw Error('STORE_EGRESS_CHANGED');
   if(!grouped&&r.egressIp===ip)throw Error('STORE_EGRESS_COLLISION');
  }
  route.egressIp=ip;
 }
}
module.exports={StoreRoutes};
