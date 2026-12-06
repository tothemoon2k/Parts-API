const fs=require('node:fs'),path=require('node:path');
const fail=code=>Object.assign(Error(code),{code});
function challengeURL(value,{allowInterstitial=false}={}){
 let url;try{url=new URL(value);}catch{throw fail('CAPTCHA_URL_INVALID');}
 if(url.protocol!=='https:'||!(url.hostname==='captcha-delivery.com'||url.hostname.endsWith('.captcha-delivery.com'))||!['/captcha/',...(allowInterstitial?['/interstitial/']:[])].includes(url.pathname)||url.username||url.password)throw fail('CAPTCHA_URL_INVALID');
 if(url.searchParams.get('t')==='bv')throw fail('CAPTCHA_PROXY_REJECTED');
 if(url.searchParams.has('t')&&url.searchParams.get('t')!=='fe')throw fail('CAPTCHA_TYPE_UNSUPPORTED');
 return url.href;
}
function taskFor({websiteURL,captchaUrl,userAgent,proxyUrl,allowInterstitial=false}){
 let site,proxy;try{site=new URL(websiteURL);proxy=new URL(proxyUrl);}catch{throw fail('CAPTCHA_CONFIGURATION_INVALID');}
 if(site.protocol!=='https:'||!['autozone.com','www.autozone.com'].includes(site.hostname)||site.username||site.password)throw fail('CAPTCHA_SITE_INVALID');
 const proxyType={'http:':'http','socks4:':'socks4','socks5:':'socks5'}[proxy.protocol];
 if(!proxyType||!proxy.hostname||!userAgent)throw fail('CAPTCHA_CONFIGURATION_INVALID');
 const proxyPort=Number(proxy.port||(proxy.protocol==='http:'?80:1080));
 return {type:'DataDomeSliderTask',websiteURL:site.href,captchaUrl:challengeURL(captchaUrl,{allowInterstitial}),userAgent,proxyType,proxyAddress:proxy.hostname,proxyPort,proxyLogin:decodeURIComponent(proxy.username),proxyPassword:decodeURIComponent(proxy.password)};
}
function solutionCookie(value){
 if(typeof value!=='string')throw fail('CAPTCHA_COOKIE_INVALID');
 value=value.trim();
 if(/[\r\n]/.test(value))throw fail('CAPTCHA_COOKIE_INVALID');
 const match=/^datadome=([^;\s]+)(?:;|$)/.exec(value);
 // Live provider responses can contain the bare token (including base64
 // padding) followed by attributes instead of a name=value cookie header.
 const first=value.split(';',1)[0];
 const token=match?.[1]||(/^[A-Za-z0-9_~+/%.-]{16,4096}={0,2}$/.test(first)?first:null);
 // DataDome documents 128–512-byte verification cookies. A provider has also
 // returned a 27-character identifier; that is not a usable verification cookie.
 if(!token||Buffer.byteLength(token)<128||Buffer.byteLength(token)>512)throw fail('CAPTCHA_COOKIE_INVALID');
 const domain=/;\s*domain=([^;]+)/i.exec(value)?.[1].toLowerCase();
 if(domain&&!['autozone.com','.autozone.com','www.autozone.com','.www.autozone.com'].includes(domain))throw fail('CAPTCHA_COOKIE_INVALID');
 return {name:'datadome',value:token,domain:domain||'.autozone.com',path:'/',secure:true,sameSite:'Lax'};
}
async function applySolutionCookie(context,cookie,log=()=>{}){
 const existing=(await context.cookies()).filter(c=>c.name==='datadome'&&['autozone.com','.autozone.com','www.autozone.com','.www.autozone.com'].includes(c.domain));
 // Host and parent-domain cookies can coexist. Remove only obsolete retailer
 // verification cookies; preserve the store, cart and all unrelated cookies.
 if(existing.length)await context.deleteCookie(...existing);
 await context.setCookie(cookie);
 const installed=(await context.cookies()).filter(c=>c.name==='datadome'&&['autozone.com','.autozone.com','www.autozone.com','.www.autozone.com'].includes(c.domain));
 log(JSON.stringify({event:'captcha_cookie_applied',removed:existing.map(c=>({domain:c.domain,path:c.path})),installed:installed.map(c=>({domain:c.domain,path:c.path,valueLength:c.value.length}))}));
}
class DailyBudget{
 constructor(file,maxTasks=36){if(!Number.isInteger(maxTasks)||maxTasks<1||maxTasks>1000)throw fail('CAPTCHA_BUDGET_INVALID');this.file=file;this.maxTasks=maxTasks;}
 reserve(){
  const day=new Date().toISOString().slice(0,10);let state={day,attempts:0};
  if(fs.existsSync(this.file)){try{const saved=JSON.parse(fs.readFileSync(this.file));if(saved.day===day)state=saved;}catch{throw fail('CAPTCHA_BUDGET_UNREADABLE');}}
  if(!Number.isInteger(state.attempts)||state.attempts<0)throw fail('CAPTCHA_BUDGET_UNREADABLE');
  if(state.attempts>=this.maxTasks)throw fail('CAPTCHA_DAILY_LIMIT');
  state.attempts++;fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});fs.writeFileSync(this.file+'.tmp',JSON.stringify(state),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);return state.attempts;
 }
}
class TwoCaptcha{
 constructor({apiKey,proxyUrl,budget,fetchImpl=fetch,timeoutMs=120000,pollMs=5000,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now,log=()=>{}}){Object.assign(this,{apiKey,proxyUrl,budget,fetchImpl,timeoutMs,pollMs,sleep,now,log});}
 get provider(){return '2captcha';}
 get apiBase(){return 'https://api.2captcha.com/';}
 validateChallengeURL(value){return challengeURL(value);}
 buildTask(input){return taskFor({...input,proxyUrl:this.proxyUrl});}
 parseSolution(result){return solutionCookie(result.solution?.cookie);}
 validTaskId(id){return Number.isSafeInteger(id)&&id>0;}
 providerErrorCode(data){return /^[A-Z0-9_]{1,80}$/.test(data.errorCode||'')?data.errorCode:'CAPTCHA_PROVIDER_ERROR';}
 forProxy(proxyUrl){return new this.constructor({apiKey:this.apiKey,proxyUrl,budget:this.budget,fetchImpl:this.fetchImpl,timeoutMs:this.timeoutMs,pollMs:this.pollMs,sleep:this.sleep,now:this.now,log:this.log});}
 async solve(input){
  if(!this.apiKey)throw fail('CAPTCHA_KEY_MISSING');
  const task=this.buildTask(input);
  const started=this.now(),deadline=started+this.timeoutMs;const attempt=this.budget.reserve();
  const post=async(method,body)=>{
   const remaining=deadline-this.now();if(remaining<=0)throw fail('CAPTCHA_TIMEOUT');
   let response,data;
   try{response=await this.fetchImpl(this.apiBase+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({clientKey:this.apiKey,...body}),signal:AbortSignal.timeout(Math.max(1,Math.min(20000,remaining)))});}catch{throw fail('CAPTCHA_TRANSPORT_FAILED');}
   if(!response.ok)throw fail('CAPTCHA_HTTP_ERROR');
   try{data=await response.json();}catch{throw fail('CAPTCHA_RESPONSE_INVALID');}
   if(data.errorId!==0)throw fail(this.providerErrorCode(data));
   return data;
  };
  // Never retry createTask: a lost response could still represent a paid task.
  const created=await post('createTask',{task});
  if(!this.validTaskId(created.taskId))throw fail('CAPTCHA_RESPONSE_INVALID');
  this.log(JSON.stringify({event:'captcha_task_created',provider:this.provider,dailyAttempt:attempt,taskId:created.taskId}));
  while(this.now()<deadline){
   await this.sleep(Math.min(this.pollMs,deadline-this.now()));
   const result=await post('getTaskResult',{taskId:created.taskId});
   if(result.status==='processing')continue;
   if(result.status!=='ready')throw fail('CAPTCHA_RESPONSE_INVALID');
   let cookie;
   try{cookie=this.parseSolution(result);}catch(e){
    const raw=result.solution?.cookie;
    this.log(JSON.stringify({event:'captcha_cookie_rejected',taskId:created.taskId,solutionKeys:Object.keys(result.solution||{}),cookieType:typeof raw,cookieLength:typeof raw==='string'?raw.length:null,hasExpectedPrefix:typeof raw==='string'&&raw.trim().startsWith('datadome='),hasEmbeddedNewline:typeof raw==='string'&&/[\r\n]/.test(raw.trim()),domain:typeof raw==='string'?/;\s*domain=([^;]+)/i.exec(raw)?.[1]:null}));
    throw e;
   }
   this.log(JSON.stringify({event:'captcha_task_solved',elapsedMs:this.now()-started,costUSD:Number.isFinite(Number(result.cost))?Number(result.cost):null}));
   return cookie;
  }
  throw fail('CAPTCHA_TIMEOUT');
 }
}
async function waitForPage({page,context,ready,timeoutMs,solver,worker,interstitialGraceMs=5000}){
 const deadline=Date.now()+timeoutMs;
 let interstitialSeenAt,interstitialURL;
 while(Date.now()<deadline){
  try{if(await page.evaluate(ready))return;}catch{}
  // The DOM src can remain /interstitial/ after the live frame redirects to
  // /captcha/. Prefer the loaded frame; retain src only for a failed navigation.
  let sources=[];try{sources=await page.$$eval('iframe',elements=>elements.map(e=>e.src));}catch{}
  const supported=url=>{try{if(solver?.validateChallengeURL)solver.validateChallengeURL(url);else challengeURL(url);return true;}catch(e){return e.code==='CAPTCHA_PROXY_REJECTED';}};
  const loaded=page.frames().map(f=>f.url()).filter(supported);
  const candidates=loaded.length?loaded:sources.filter(supported);
  const captchaUrl=candidates.find(url=>new URL(url).pathname==='/captcha/')||candidates[0];
  if(captchaUrl){
   if(new URL(captchaUrl).pathname==='/interstitial/'){
    if(interstitialURL!==captchaUrl){interstitialURL=captchaUrl;interstitialSeenAt=Date.now();}
    // Let the ordinary browser device check finish before requesting a paid
    // solution for an intermediate URL that may already be obsolete.
    if(Date.now()-interstitialSeenAt<interstitialGraceMs){await new Promise(r=>setTimeout(r,500));continue;}
   }
   if(!solver)throw fail('CAPTCHA_KEY_MISSING');
   if(worker.captchaAttempts>=2)throw fail('CAPTCHA_WORKER_LIMIT');
   worker.captchaAttempts++;
   const cookie=await solver.solve({websiteURL:page.url(),captchaUrl,userAgent:await page.evaluate(()=>navigator.userAgent)});
   await applySolutionCookie(context,cookie,solver.log);
   await page.reload({waitUntil:'domcontentloaded',timeout:30000});
   // A provider solution is not evidence of acceptance by the retailer.
   try{await page.waitForFunction(ready,{timeout:30000,polling:500});}
   catch{throw fail('CAPTCHA_SOLUTION_NOT_ACCEPTED');}
   return;
  }
  await new Promise(r=>setTimeout(r,500));
 }
 throw fail('PAGE_READINESS_TIMEOUT');
}
module.exports={TwoCaptcha,DailyBudget,taskFor,solutionCookie,challengeURL,waitForPage,applySolutionCookie};
