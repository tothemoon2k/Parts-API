const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const puppeteer=require('puppeteer-core');
const {client,COMMON}=require('./lib/autozone-api.cjs');
const {createInventoryProvider}=require('./lib/pool-inventory-provider.cjs');
const {lookup}=require('./lib/lookup-core.cjs');
const {DailyBudget,waitForPage}=require('./lib/twocaptcha.cjs');
const {solverConfiguration}=require('./lib/capsolver.cjs');
const {loadSeed,saveSeed}=require('./lib/verification-seed.cjs');
const {StoreRoutes}=require('./lib/store-routes.cjs');
const {proxyFailureCode}=require('./lib/proxy-diagnostics.cjs');
const {navigateForReadiness}=require('./lib/page-navigation.cjs');
const {createCatalogTransport}=require('./lib/catalog-transport.cjs');
const {attachIdleTunnelCleanup}=require('./lib/proxy-lifecycle.cjs');
const {SessionMaintenance}=require('./lib/session-maintenance.cjs');

class Runtime {
 constructor({dataDir=process.env.PARTS_DATA_DIR||'/var/lib/parts-api',chrome=process.env.CHROME_PATH||'/usr/bin/google-chrome-stable',log=console.log}={}){
  this.dataDir=dataDir;this.chrome=chrome;this.log=log;this.workers=[];this.sharedRouteSeeds=new Map();this.shareVerification=process.env.PARTS_SHARE_VERIFICATION==='1';this.state='starting';this.stopping=false;
  this.startedAt=new Date().toISOString();this.lookupActive=false;this.maintenance=new SessionMaintenance(this);
  this.stores=JSON.parse(fs.readFileSync(path.join(__dirname,'lib/charlotte-store-directory.json'))).stores;
 }
 status(){const tunnels=[this.proxyTunnels,...(this.storeRoutes?.routes?.values()||[])].map(r=>r?.tunnels||r).filter(r=>Number.isFinite(r?.active));return {state:this.state,ready:this.state==='ready'&&this.workers.length===this.stores.length&&this.workers.every(w=>w.ready&&!w.api.blocked&&!w.api.unavailable),readyStores:this.workers.filter(w=>w.ready&&!w.api.blocked&&!w.api.unavailable).length,totalStores:this.stores.length,browserVersion:this.browserVersion,network:this.proxy?'configured-proxy':'direct',catalogNetwork:this.catalogTransport?.network||'uninitialized',storeConnectionMode:this.storeRoutes?(this.storeRoutes.allowSharedRoutes?'grouped-pinned':'per-store-pinned'):'shared',egressVerified:this.egressVerified===true,solverEnabled:!!this.solver,proxyTunnels:{active:tunnels.reduce((n,r)=>n+r.active,0),idleClosed:tunnels.reduce((n,r)=>n+r.idleClosed,0)},failure:this.failure||null,startedAt:this.startedAt,browserConnected:this.browser?.connected===true,maintenance:this.maintenance.status(),lookupActive:this.lookupActive};}
 async start(){
  this.maintenance.start();
  try{
   fs.mkdirSync(this.dataDir,{recursive:true,mode:0o700});
   this.catalogTransport=createCatalogTransport();
   if(process.env.PARTS_STORE_PROXIES_FILE)this.storeRoutes=new StoreRoutes({file:process.env.PARTS_STORE_PROXIES_FILE,storeIds:this.stores.map(s=>s.id),allowSharedRoutes:process.env.PARTS_ALLOW_SHARED_STORE_ROUTES==='1'});
   const solverConfig=solverConfiguration();
   if(solverConfig){
    const {Agent,fetch:directFetch}=require('undici');this.solverAgent=new Agent();
    this.solver=new solverConfig.Solver({...solverConfig,budget:new DailyBudget(path.join(this.dataDir,'captcha-budget.json'),Number(process.env.CAPTCHA_MAX_TASKS_PER_DAY||36)),fetchImpl:(url,options)=>directFetch(url,{...options,dispatcher:this.solverAgent}),log:this.log});
   }
   let proxyServer;
   if(process.env.PARTS_PROXY_URL){
    const {Server}=require('proxy-chain');
    const {attachDiagnostics}=require('./lib/proxy-diagnostics.cjs');
    const upstream=new URL(process.env.PARTS_PROXY_URL);
    if(!['http:','https:'].includes(upstream.protocol))throw Error('Unsupported proxy scheme');
    this.proxy=new Server({host:'127.0.0.1',port:0,prepareRequestFunction:({request})=>({upstreamProxyUrl:upstream.href,customTag:{targetHost:request.method==='CONNECT'?request.url.split(':')[0]:new URL(request.url).hostname}})});
    this.proxyDiagnostics=attachDiagnostics(this.proxy);this.proxyTunnels=attachIdleTunnelCleanup(this.proxy);await this.proxy.listen();proxyServer='http://127.0.0.1:'+this.proxy.port;
    const {ProxyAgent,setGlobalDispatcher}=require('undici');this.dispatcher=new ProxyAgent(proxyServer);setGlobalDispatcher(this.dispatcher);
   }
   const reservation=net.createServer();await new Promise(r=>reservation.listen(0,'127.0.0.1',r));const port=reservation.address().port;await new Promise(r=>reservation.close(r));
   const args=['--no-first-run','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+path.join(this.dataDir,'chrome-profile'),'--new-window','about:blank'];
   if(proxyServer)args.push('--proxy-server='+proxyServer);
   // Regular headed Chrome with native UA/client hints. Keep Chrome's sandbox enabled.
   const chromeLog=fs.openSync(path.join(this.dataDir,'chrome.log'),'a',0o600);
   try{this.child=spawn(this.chrome,args,{stdio:['ignore','ignore',chromeLog]});}finally{fs.closeSync(chromeLog);}
   let spawnError;this.child.on('error',e=>{spawnError=e;});
   const endpoint='http://127.0.0.1:'+port;
   // Debugger is loopback and must never pass through an optional egress proxy.
   const localFetch=require('undici').fetch;const localAgent=new (require('undici').Agent)();
   try{
    let ready=false;
    for(let i=0;i<100;i++){
     if(spawnError)throw spawnError;if(this.child.exitCode!==null)throw Error('Chrome exited before startup');
     try{const response=await localFetch(endpoint+'/json/version',{dispatcher:localAgent,signal:AbortSignal.timeout(500)});if(response.ok){this.debuggerWs=(await response.json()).webSocketDebuggerUrl;ready=!!this.debuggerWs;}}catch{}
     if(ready)break;await new Promise(r=>setTimeout(r,250));
    }
    if(!ready)throw Error('Chrome startup timeout');
   }finally{await localAgent.close();}
   this.browser=await puppeteer.connect({browserWSEndpoint:this.debuggerWs,defaultViewport:null,protocolTimeout:45000});
   this.browserVersion=await this.browser.version();
   this.browser.on('disconnected',()=>{if(!this.stopping){this.state='unavailable';this.failure='BROWSER_DISCONNECTED';}});
   const ipResponse=await fetch('https://api.ipify.org?format=json',{signal:AbortSignal.timeout(20000)});
   if(!ipResponse.ok)throw Error('Egress check failed: '+ipResponse.status);
   const serverIp=(await ipResponse.json()).ip;
   const ipPage=await this.browser.newPage();
   try{
    await ipPage.goto('https://api.ipify.org?format=json',{waitUntil:'domcontentloaded',timeout:20000});
    const browserIp=await ipPage.evaluate(()=>JSON.parse(document.body.innerText).ip);
    if(typeof serverIp!=='string'||serverIp!==browserIp)throw Error('Browser and configured proxy egress differ');
    this.egressVerified=true;
    this.seedIdentity={browserVersion:this.browserVersion,userAgent:await ipPage.evaluate(()=>navigator.userAgent),egressIp:serverIp};
   }finally{await ipPage.close();}
   if(process.env.PARTS_REUSE_VERIFICATION==='1'){
    this.seedFile=path.join(this.dataDir,'verification-seed.json');
    this.verificationCookies=loadSeed(this.seedFile,this.seedIdentity);
    this.log(JSON.stringify({event:'verification_seed_loaded',cookieCount:this.verificationCookies.length}));
   }
   await this.fillPool();
  }catch(e){
   this.state='unavailable';this.failure=proxyFailureCode(this.proxyDiagnostics)||e.message;
   if(this.proxyDiagnostics)fs.writeFileSync(path.join(this.dataDir,'proxy-diagnostics.json'),JSON.stringify(this.proxyDiagnostics,null,2),{mode:0o600});
   this.log(JSON.stringify({event:'startup_failed',error:this.failure}));
  }
 }
 fillPool(){
  if(this.lookupActive)return Promise.reject(Object.assign(Error('LOOKUP_BUSY'),{code:'LOOKUP_BUSY'}));
  if(this.preparation)return this.preparation;
  if(this.stopping)return Promise.resolve();
  this.state='preparing';this.failure=null;
  this.preparation=this.prepareMissing().finally(()=>{this.preparation=null;});
  return this.preparation;
 }
 async prepareMissing(){
  let halt=false,next=0;
  const rejectedRoutes=new Map();
  const routeFailures=new Set(['PROXY_EXIT_UNAVAILABLE','PROXY_SESSION_FAILED','CAPTCHA_PROXY_REJECTED']);
  const stopGroup=new Set([...routeFailures,'CAPTCHA_CHALLENGE_UNSUPPORTED']);
  const pending=this.stores.filter(s=>!this.workers.some(w=>w.storeNumber===String(s.id)&&w.ready&&!w.api.blocked&&!w.api.unavailable));
  const prepareOne=async(store,routeKey=this.storeRoutes?undefined:null)=>{
   const index=this.workers.findIndex(w=>w.storeNumber===String(store.id));
   try{
    if(index>=0){const [old]=this.workers.splice(index,1);await old.context?.close();}
    const worker=await this.prepare(store);
    // A sibling may have rejected this shared exit while preparation awaited
    // network I/O. A late success must not revive the rejected route.
    if(rejectedRoutes.has(routeKey))worker.ready=false;
    this.workers.push(worker);
   }catch(e){
    this.failure=e.message;
    if(routeKey!==undefined&&routeFailures.has(e.code||e.message)){
     rejectedRoutes.set(routeKey,e.code||e.message);
     this.sharedRouteSeeds.delete(routeKey);
     for(const worker of this.workers){
      const key=worker.routeKey??this.storeRoutes?.routes?.get(worker.storeNumber)?.upstream??null;
      if(key===routeKey)worker.ready=false;
     }
    }
    // Stop account-wide or route-wide failures; one rejected store must not
    // discard healthy contexts or prevent other independent stores preparing.
    if(['PROXY_TRAFFIC_LIMIT','PROXY_RATE_LIMITED','PROXY_AUTHENTICATION_FAILED','CAPTCHA_DAILY_LIMIT','CAPTCHA_KEY_MISSING','ERROR_ZERO_BALANCE','ERROR_KEY_DOES_NOT_EXIST','CAPTCHA_CONFIGURATION_INVALID'].includes(e.code||e.message)||(!this.storeRoutes&&stopGroup.has(e.code||e.message)))halt=true;
    this.log(JSON.stringify({event:'preparation_failed',store:store.id,error:e.message}));
    return e.code||e.message;
   }
  };
  if(this.storeRoutes?.allowSharedRoutes){
   // Keep each pinned route active and establish its verification once before
   // preparing its other stores. At most three groups and two stores per
   // verified group prepare at once; live inventory concurrency remains18.
   const groups=new Map();
   for(const store of pending){const key=(await this.storeRoutes.get(store.id)).upstream;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(store);}
   const queues=[...groups.entries()];let groupIndex=0;
   await Promise.all(Array.from({length:Math.min(3,queues.length)},async()=>{
    while(groupIndex<queues.length&&!halt&&!this.stopping){
     const [routeKey,queue]=queues[groupIndex++];let storeIndex=0;
     // Establish a route's first context before sharing its verification.
     let routeFailed=stopGroup.has(await prepareOne(queue[storeIndex++],routeKey));
     await Promise.all(Array.from({length:2},async()=>{while(storeIndex<queue.length&&!halt&&!routeFailed&&!this.stopping){if(stopGroup.has(await prepareOne(queue[storeIndex++],routeKey)))routeFailed=true;}}));
    }
   }));
  }else{
   if(!this.workers.length&&pending.length)await prepareOne(pending[next++]);
   await Promise.all(Array.from({length:2},async()=>{
    while(next<pending.length&&!halt&&!this.stopping)await prepareOne(pending[next++]);
   }));
  }
  if(!this.stopping){
   this.state=this.stores.every(s=>this.workers.some(w=>w.storeNumber===String(s.id)&&w.ready&&!w.api.blocked&&!w.api.unavailable))?'ready':'unavailable';
   if(this.state==='ready')this.failure=null;
  }
  this.log(JSON.stringify({event:'pool_status',...this.status()}));
 }
 loadWorkerSeed(route,file,identity){
  if(!file)return [];
  const shared=this.shareVerification&&this.storeRoutes?.allowSharedRoutes&&this.sharedRouteSeeds.get(route.upstream);
  const cookies=shared?loadSeed(shared,identity):[];
  return cookies.length?cookies:loadSeed(file,identity);
 }
 async prepare(store){
  const route=this.storeRoutes?await this.storeRoutes.get(store.id):null;
  const context=await this.browser.createBrowserContext(route?{proxyServer:route.localURL}:{});const page=await context.newPage();page.setDefaultNavigationTimeout(30000);
  const dir=path.join(this.dataDir,'captures',String(store.id));fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const worker={storeNumber:String(store.id),routeKey:route?.upstream||null,page,context,run:{dir},ready:false,captchaAttempts:0};worker.api=client(worker);
  const started=performance.now(),proxyEvents=route?.diagnostics||this.proxyDiagnostics||[],diagnosticStart=proxyEvents.length;
  try{
   let identity=this.seedIdentity,seedFile=this.seedFile,cookies=this.verificationCookies,solver=this.solver;
   if(route){
    await page.goto('https://api.ipify.org?format=json',{waitUntil:'domcontentloaded',timeout:20000});
    const browserIp=await page.evaluate(()=>JSON.parse(document.body.innerText).ip);
    const response=await require('undici').fetch('https://api.ipify.org?format=json',{dispatcher:route.agent,signal:AbortSignal.timeout(20000)});
    if(!response.ok||(await response.json()).ip!==browserIp)throw Error('STORE_EGRESS_MISMATCH');
    this.storeRoutes.assignEgress(store.id,browserIp);
    identity={browserVersion:this.browserVersion,userAgent:await page.evaluate(()=>navigator.userAgent),egressIp:browserIp};
    seedFile=this.seedFile?path.join(this.dataDir,'store-routes',String(store.id),'verification-seed.json'):null;
    cookies=this.loadWorkerSeed(route,seedFile,identity);
    if(this.solver)solver=this.solver.forProxy(route.upstream);
    this.log(JSON.stringify({event:'store_egress_verified',store:store.id,seedCookies:cookies.length}));
   }
   if(cookies?.length)await context.setCookie(...cookies);
   await navigateForReadiness(page,'https://www.autozone.com/',()=>waitForPage({page,context,solver,worker,timeoutMs:45000,ready:()=>/Auto Parts.*AutoZone|AutoZone.*Auto Parts/.test(document.title)&&document.body?.innerText.includes('Add Vehicle')}));
   await navigateForReadiness(page,'https://www.autozone.com/p/duralast-alternator-11352/974026',()=>waitForPage({page,context,solver,worker,timeoutMs:25000,ready:()=>['Regular Price','Refundable Core Charge','In-Store Pickup'].every(t=>document.body?.innerText.includes(t))}));
   await new Promise(r=>setTimeout(r,35000));
   const selected=await worker.api.request('/ecomm/b2c/v1/store/preferredStore',{method:'POST',headers:{...COMMON,'content-type':'application/json;charset=UTF-8'},body:{storeNumber:worker.storeNumber},label:'initialize-store'});
   if(selected.status!==200)throw Error('Store selection failed: '+(selected.status||'transport'));
   const verified=await worker.api.request('/ecomm/b2c/browse/v3/skus/price-availability/974026',{label:'verify-store'});
   if(verified.status!==200||!Array.isArray(verified.data)||String(verified.data[0]?.preferredStoreNumber)!==worker.storeNumber)throw Error('Store verification failed: '+(verified.status||'transport'));
   if(seedFile){const saved=saveSeed(seedFile,await context.cookies(),identity);if(!route)this.verificationCookies=saved;else if(this.shareVerification&&this.storeRoutes.allowSharedRoutes&&saved.length)this.sharedRouteSeeds.set(route.upstream,seedFile);}
   worker.lastVerifiedAt=Date.now();worker.ready=true;this.log(JSON.stringify({event:'store_ready',store:store.id,elapsedMs:Math.round(performance.now()-started)}));return worker;
  }catch(e){
   const recentProxyEvents=proxyEvents.slice(diagnosticStart),proxyCode=proxyFailureCode(recentProxyEvents);
   if(proxyCode)e=Object.assign(Error(proxyCode),{code:proxyCode});
   if(recentProxyEvents.length)fs.writeFileSync(path.join(dir,'proxy-diagnostics.json'),JSON.stringify(recentProxyEvents),{mode:0o600});
   try{await page.screenshot({path:path.join(dir,'preparation-failure.png')});fs.writeFileSync(path.join(dir,'preparation-failure.json'),JSON.stringify({error:e.message,title:await page.title(),url:page.url(),text:(await page.evaluate(()=>document.body?.innerText||'')).slice(0,3000)}),{mode:0o600});}catch{}
   await context.close();throw e;
  }
 }
 async lookup(input){
  if(this.lookupActive)throw Error('LOOKUP_BUSY');
  if(!this.status().ready)throw Error('POOL_NOT_READY');
  this.lookupActive=true;
  try{return await this.performLookup(input);}finally{this.lookupActive=false;}
 }
 async performLookup(input){
  const result=await lookup(input,{inventoryProvider:createInventoryProvider(this.workers,{concurrency:18}),concurrency:18,timeoutMs:10000,fetchImpl:this.catalogTransport?.fetchImpl||fetch,outputDirectory:process.env.PARTS_RAW_CAPTURE==='1'?path.join(this.dataDir,'lookups',String(Date.now())):undefined});
  const failed=this.workers.some(w=>!w.ready||w.api.blocked||w.api.unavailable);
  const blocked=result.errors.some(e=>e.code==='UPSTREAM_BLOCKED');
  if(!result.dataComplete||failed||blocked||result.inventoryTiming?.stores?.some(s=>s.attemptErrors?.length)){
   // Preserve diagnostics before recovery replaces a route or context. These
   // contain only allowlisted status/error metadata, not proxy credentials.
   const capturedAt=new Date().toISOString();
   const routes=this.storeRoutes?[...this.storeRoutes.routes].map(([storeNumber,route])=>({storeNumber,events:route.diagnostics})):[];
   try{fs.writeFileSync(path.join(this.dataDir,'lookup-proxy-failure-'+Date.now()+'.json'),JSON.stringify({capturedAt,defaultRoute:this.proxyDiagnostics||[],routes}),{mode:0o600});}
   catch{this.log(JSON.stringify({event:'proxy_diagnostic_write_failed'}));}
  }
  if(failed||blocked){
   this.state='unavailable';this.failure='UPSTREAM_SESSION_UNAVAILABLE';
   // Maintenance repairs after this lookup releases its lease; its retries
   // back off independently of the lookup deadline and keep the daily budget.
  }
  return result;
 }
 async recover(){
  if(this.stopping||this.lookupActive||this.preparation||this.status().ready)return;
  this.state='recovering';
  try{await this.fillPool();}catch(e){this.state='unavailable';this.failure=e.message;}
  this.log(JSON.stringify({event:'pool_recovery_finished',...this.status()}));
 }
 async close(){this.stopping=true;this.maintenance.stop();this.state='stopping';try{await this.browser?.close();}finally{this.child?.kill('SIGTERM');await this.catalogTransport?.close();await this.dispatcher?.close();await this.solverAgent?.close();await this.storeRoutes?.close();await this.proxy?.close(true);}}
}
module.exports={Runtime};
