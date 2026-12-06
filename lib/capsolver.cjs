const {TwoCaptcha,taskFor,challengeURL}=require('./twocaptcha.cjs');
const fail=code=>Object.assign(Error(code),{code});

// Contract: https://docs.capsolver.com/en/guide/captcha/datadome/
// Reuse the bounded task lifecycle, cookie checks and shared spending ledger.
// Actual retailer acceptance is still checked by waitForPage after installation.
class CapSolver extends TwoCaptcha{
 constructor(options){super({pollMs:1000,...options});}
 get provider(){return 'capsolver';}
 get apiBase(){return 'https://api.capsolver.com/';}
 validTaskId(id){return typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);}
 validateChallengeURL(value){return challengeURL(value,{allowInterstitial:true});}
 providerErrorCode(data){
  // Do not spend another task on sibling stores when the provider explicitly
  // identifies a blocked challenge URL. Preserve unrelated validation errors.
  if(data.errorCode==='ERROR_INVALID_TASK_DATA'&&/^blocked captcha page url is not supported\.?$/i.test(data.errorDescription||''))return 'CAPTCHA_CHALLENGE_UNSUPPORTED';
  return super.providerErrorCode(data);
 }
 buildTask(input){
  const base=taskFor({...input,proxyUrl:this.proxyUrl,allowInterstitial:true});
  // Preserve native browser identity. Reject unsupported identities rather than
  // silently changing the UA to match the solver's supported list.
  const supported=/^Mozilla\/5\.0 \((?:Windows NT 10\.0; Win64; x64|Macintosh; Intel Mac OS X 10_15_7)\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/(14\d|15\d)\.0\.0\.0 Safari\/537\.36$/;
  if(!supported.test(base.userAgent))throw fail('CAPTCHA_USER_AGENT_UNSUPPORTED');
  if(base.proxyType!=='http'||[base.proxyAddress,base.proxyLogin,base.proxyPassword].some(v=>/[:\r\n]/.test(v)))throw fail('CAPTCHA_CONFIGURATION_INVALID');
  const proxy=[base.proxyAddress,base.proxyPort];
  if(base.proxyLogin||base.proxyPassword)proxy.push(base.proxyLogin,base.proxyPassword);
  return {type:'DatadomeSliderTask',proxy:proxy.join(':'),captchaUrl:base.captchaUrl,userAgent:base.userAgent};
 }
}
function solverConfiguration(env=process.env){
 const provider=env.CAPTCHA_PROVIDER||(env.CAPSOLVER_API_KEY?'capsolver':env.TWOCAPTCHA_API_KEY?'2captcha':null);
 if(!provider)return null;
 if(!['2captcha','capsolver'].includes(provider))throw fail('CAPTCHA_CONFIGURATION_INVALID');
 const apiKey=provider==='capsolver'?env.CAPSOLVER_API_KEY:env.TWOCAPTCHA_API_KEY;
 if(!apiKey)throw fail('CAPTCHA_KEY_MISSING');
 return {Solver:provider==='capsolver'?CapSolver:TwoCaptcha,apiKey,proxyUrl:env.CAPTCHA_PROXY_URL||(provider==='2captcha'?env.TWOCAPTCHA_PROXY_URL:null)||env.PARTS_PROXY_URL};
}
module.exports={CapSolver,solverConfiguration};
