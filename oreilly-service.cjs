// Independent O'Reilly worker. Reuses its retained Chrome profile; AutoZone is untouched.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const puppeteer=require('puppeteer-core');
const{createServer}=require('./http.cjs'),{rotatingLog}=require('./lib/rotating-log.cjs');
const{OreillyRecovery}=require('./lib/retailers/oreilly/recovery.cjs'),{RecoveryBudget}=require('./lib/retailers/oreilly/recovery-budget.cjs');
const{AccessHealth}=require('./lib/retailers/oreilly/access-health.cjs'),{responseDiagnostic}=require('./lib/retailers/oreilly/diagnostics.cjs');
const stores=require('./lib/retailers/oreilly/charlotte-stores.json').stores;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const code=e=>/^[A-Z][A-Z0-9_]+$/.test(e?.code||e?.message||'')?(e.code||e.message):'OREILLY_SERVICE_ERROR';
async function main(){
 const file=process.env.OREILLY_SERVICE_CONFIG;if(!file)throw Error('OREILLY_SERVICE_CONFIG_REQUIRED');
 const cfg=JSON.parse(fs.readFileSync(file,'utf8'));
 if(typeof cfg.token!=='string'||cfg.token.length<32||!path.isAbsolute(cfg.profile)||!path.isAbsolute(cfg.stateRoot)||!path.isAbsolute(cfg.chrome))throw Error('OREILLY_SERVICE_CONFIG_INVALID');
 fs.mkdirSync(cfg.stateRoot,{recursive:true});const rawLog=rotatingLog(path.join(cfg.stateRoot,'application.jsonl'));const log=entry=>rawLog(JSON.stringify({at:new Date().toISOString(),...JSON.parse(entry)}));
 const startedAt=new Date().toISOString();let browser,controller,page,closing=false,starting=true,maintenance,lastTickAt=null,lastError=null;
 const status=()=>({...(controller?.status()||{retailer:'oreilly',ready:false}),ready:!starting&&!closing&&!!browser?.connected&&!page?.isClosed()&&controller?.status().ready===true,browserConnected:!!browser?.connected,startedAt,lastTickAt,pid:process.pid,profilePersistent:true,lastError});
 const worker={status,lookup:input=>controller.lookup(input)};
 const internal=createServer({runtime:{status},retailers:{oreilly:worker},token:cfg.token,log});
 const ingress=createServer({runtime:{status:()=>({ready:false})},retailers:{oreilly:worker},token:cfg.token,log,customerOnly:true,tls:{pfx:fs.readFileSync(cfg.tlsPfx),passphrase:fs.readFileSync(cfg.tlsPassphraseFile,'utf8').trim(),minVersion:'TLSv1.2'}});
 for(const server of [internal,ingress]){server.requestTimeout=15000;server.headersTimeout=10000;}
 await new Promise((resolve,reject)=>{internal.once('error',reject);internal.listen(cfg.localPort||8092,'127.0.0.1',resolve);});
 await new Promise((resolve,reject)=>{ingress.once('error',reject);ingress.listen(cfg.ingressPort||8444,cfg.ingressHost,resolve);});
 const close=async()=>{if(closing)return;closing=true;clearInterval(maintenance);await Promise.all([internal,ingress].map(s=>new Promise(r=>s.close(r))));try{await controller?.close();}finally{await browser?.disconnect();}};
 process.on('SIGTERM',()=>close().then(()=>process.exit(0)));process.on('SIGINT',()=>close().then(()=>process.exit(0)));
 const connect=()=>puppeteer.connect({browserURL:'http://127.0.0.1:'+(cfg.debuggerPort||9333),defaultViewport:null});
 try{browser=await connect();}catch{
  // A separate Windows process group keeps Chrome alive when Node's console
  // exits. The retained profile remains the same if Chrome itself must restart.
  const chrome=spawn(cfg.chrome,['--user-data-dir='+cfg.profile,'--remote-debugging-port='+(cfg.debuggerPort||9333),'--remote-debugging-address=127.0.0.1','--no-first-run','--no-default-browser-check','about:blank'],{stdio:'ignore',detached:true});chrome.unref();
  for(let attempt=0;attempt<40;attempt++){try{browser=await connect();break;}catch{await sleep(500);}}
 }
 if(!browser)throw Error('OREILLY_BROWSER_UNAVAILABLE');
 if(browser.browserContexts().length!==1)throw Error('OREILLY_SINGLE_DEFAULT_CONTEXT_REQUIRED');
 const pages=await browser.defaultBrowserContext().pages();page=pages.find(p=>p.url().startsWith('https://www.oreillyauto.com/'))||pages.find(p=>p.url()==='about:blank')||pages[0]||await browser.newPage();
 controller=new AccessHealth(new OreillyRecovery({recoveryBudget:new RecoveryBudget(path.join(cfg.stateRoot,'recovery-budget.json')),runtimeOptions:{browser,onResponse:r=>{if(r.status!==200||r.denied||r.error)log(JSON.stringify(responseDiagnostic(r)));},assignments:[{pageId:page.target()._targetId,storeIds:stores.map(s=>String(s.id))}],singleDefaultContext:true,singleUnitMode:'neighbor-stores',catalogReadMode:'parallel',catalogConcurrency:3,detailConcurrency:4,concurrencyPerStore:8,requestConcurrency:8,cartSetup:'shopping-list',inventoryReadMode:'parallel-fragments'}}),{log:event=>log(JSON.stringify(event))});
 try{await controller.start();}catch(e){lastError=code(e);log(JSON.stringify({event:'oreilly_preparation_failed',code:lastError}));}finally{starting=false;}
 let previous='';
 const tick=async()=>{
  if(closing)return;lastTickAt=new Date().toISOString();
  // Reattach the existing profile after a lost page/browser; never clear its data.
  if(!browser.connected||page.isClosed()){log(JSON.stringify({event:'oreilly_browser_disconnected'}));await close();process.exit(1);return;}
  try{await controller.maintain();}catch(e){lastError=code(e);}
  const state=status(),brief=JSON.stringify({ready:state.ready,recovery:state.recovery,lastError:state.lastError});if(brief!==previous){previous=brief;log(JSON.stringify({event:'oreilly_status',...state}));}
  fs.writeFileSync(path.join(cfg.stateRoot,'status.json'),JSON.stringify(state));
 };
 maintenance=setInterval(()=>tick().catch(e=>log(JSON.stringify({event:'oreilly_maintenance_failed',code:code(e)}))),15000);await tick();
 log(JSON.stringify({event:'oreilly_listening',localPort:cfg.localPort||8092,ingressPort:cfg.ingressPort||8444}));
}
if(require.main===module)main().catch(e=>{console.error(JSON.stringify({event:'oreilly_start_failed',code:code(e)}));process.exit(1);});
module.exports={main};
