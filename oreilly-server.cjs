// Opt-in local staging entrypoint. Production server.cjs remains AutoZone-only
// until O'Reilly session recovery, cloud operation and broader searches pass.
const fs=require('node:fs');
const puppeteer=require('puppeteer-core');
const {createServer}=require('./http.cjs');
const {OreillyRuntime}=require('./lib/retailers/oreilly/runtime.cjs');
const {OreillyRecovery}=require('./lib/retailers/oreilly/recovery.cjs');
async function main(){
 const token=process.env.PARTS_API_TOKEN;if(!token||token.length<32)throw Error('PRIVATE_API_TOKEN_REQUIRED');
 if(!process.env.OREILLY_BROWSER_FILE||!process.env.OREILLY_POOL_FILE)throw Error('OREILLY_PREPARED_POOL_REQUIRED');
 const singleDefaultContext=process.env.OREILLY_SINGLE_DEFAULT_CONTEXT??'true';
 if(!['true','false'].includes(singleDefaultContext))throw Error('OREILLY_SESSION_POLICY_INVALID');
 const recoveryEnabled=process.env.OREILLY_RECOVERY_ENABLED??'false';
 if(!['true','false'].includes(recoveryEnabled))throw Error('OREILLY_RECOVERY_CONFIG_INVALID');
 if(recoveryEnabled==='true'&&singleDefaultContext!=='true')throw Error('OREILLY_RECOVERY_SINGLE_PROFILE_REQUIRED');
 const singleUnitMode=process.env.OREILLY_SINGLE_UNIT_MODE||'selected-store';
 const {ws}=JSON.parse(fs.readFileSync(process.env.OREILLY_BROWSER_FILE,'utf8'));
 const url=new URL(ws);if(url.protocol!=='ws:'||!['127.0.0.1','[::1]','localhost'].includes(url.hostname))throw Error('LOOPBACK_BROWSER_REQUIRED');
 const assignments=JSON.parse(fs.readFileSync(process.env.OREILLY_POOL_FILE,'utf8'));
 const browser=await puppeteer.connect({browserWSEndpoint:ws,defaultViewport:null});let server,oreilly,maintenance;
 try{
  const runtimeOptions={browser,assignments,concurrencyPerStore:4,initializeBrowser:true,singleDefaultContext:singleDefaultContext==='true',singleUnitMode,catalogReadMode:process.env.OREILLY_CATALOG_READ_MODE||'serial'};
  oreilly=recoveryEnabled==='true'?new OreillyRecovery({runtimeOptions}):new OreillyRuntime(runtimeOptions);await oreilly.start();
  server=createServer({runtime:{status:()=>({ready:false})},retailers:{oreilly},token,customerOnly:true});
  server.requestTimeout=15000;server.headersTimeout=10000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(Number(process.env.OREILLY_PORT||8092),'127.0.0.1',resolve);});
  console.log(JSON.stringify({event:oreilly.status().ready?'oreilly_staging_ready':'oreilly_staging_unavailable',...oreilly.status()}));
  if(recoveryEnabled==='true'){let previous=JSON.stringify(oreilly.status().recovery);maintenance=setInterval(async()=>{try{const state=await oreilly.maintain(),next=JSON.stringify(state.recovery);if(next!==previous){previous=next;console.log(JSON.stringify({event:'oreilly_recovery_status',...state}));}}catch{console.error(JSON.stringify({event:'oreilly_recovery_failed'}));}},30000);maintenance.unref();}
  let closing=false;const close=async()=>{if(closing)return;closing=true;clearInterval(maintenance);await new Promise(resolve=>server.close(resolve));if(oreilly.close)await oreilly.close();else oreilly.dispose();await browser.disconnect();};
  process.on('SIGINT',close);process.on('SIGTERM',close);
 }catch(e){clearInterval(maintenance);server?.close();try{if(oreilly?.close)await oreilly.close();else oreilly?.dispose();}catch{}await browser.disconnect();throw e;}
}
if(require.main===module)main().catch(e=>{console.error(JSON.stringify({event:'oreilly_start_failed',code:/^[A-Z_]+$/.test(e.message)?e.message:'STARTUP_FAILED'}));process.exitCode=1;});
module.exports={main};
