const test=require('node:test'),assert=require('node:assert/strict');
const {CapSolver,solverConfiguration}=require('./capsolver.cjs');
const {TwoCaptcha}=require('./twocaptcha.cjs');
const input={websiteURL:'https://www.autozone.com/',captchaUrl:'https://geo.captcha-delivery.com/captcha/?t=fe&cid=test',userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'};
const proxyUrl='http://user-session-fixed:private%21@proxy.example:7000';
test('provider rejection of a blocked challenge stops route retries without exposing provider text',async()=>{
 let reserved=0;
 const solver=new CapSolver({apiKey:'key',proxyUrl,budget:{reserve:()=>++reserved},sleep:async()=>{},fetchImpl:async()=>({ok:true,json:async()=>({errorId:1,errorCode:'ERROR_INVALID_TASK_DATA',errorDescription:'blocked captcha page url is not supported'})})});
 await assert.rejects(solver.solve(input),{code:'CAPTCHA_CHALLENGE_UNSUPPORTED'});assert.equal(reserved,1);
 assert.equal(solver.providerErrorCode({errorCode:'ERROR_INVALID_TASK_DATA',errorDescription:'some other invalid field'}),'ERROR_INVALID_TASK_DATA');
 assert.equal(new TwoCaptcha({}).providerErrorCode({errorCode:'ERROR_INVALID_TASK_DATA',errorDescription:'blocked captcha page url is not supported'}),'ERROR_INVALID_TASK_DATA');
});
test('CapSolver recognizes documented device checks without broadening other providers',()=>{
 const url='https://geo.captcha-delivery.com/interstitial/?cid=test';
 const cap=new CapSolver({proxyUrl}),two=new TwoCaptcha({proxyUrl});
 assert.equal(cap.validateChallengeURL(url),url);
 assert.equal(cap.buildTask({...input,captchaUrl:url}).captchaUrl,url);
 assert.throws(()=>two.validateChallengeURL(url),{code:'CAPTCHA_URL_INVALID'});
 for(const invalid of ['https://evil.example/interstitial/','https://geo.captcha-delivery.com/other/','http://geo.captcha-delivery.com/interstitial/'])assert.throws(()=>cap.validateChallengeURL(invalid),{code:'CAPTCHA_URL_INVALID'});
 assert.throws(()=>cap.validateChallengeURL(url+'&t=bv'),{code:'CAPTCHA_PROXY_REJECTED'});
});
test('page readiness sends a supported device check to CapSolver and verifies acceptance',async()=>{
 const {waitForPage}=require('./twocaptcha.cjs');
 const captchaUrl='https://geo.captcha-delivery.com/interstitial/?cid=test';let received,verified=false;
 const solver=new CapSolver({proxyUrl});solver.solve=async args=>{received=args;return {name:'datadome',value:'V'.repeat(128),domain:'.autozone.com',path:'/'};};
 const page={evaluate:async fn=>fn.toString().includes('navigator')?input.userAgent:false,$$eval:async()=>[captchaUrl],frames:()=>[],url:()=>input.websiteURL,reload:async()=>{},waitForFunction:async()=>{verified=true;}};
 await waitForPage({page,context:{cookies:async()=>[],setCookie:async()=>{}},ready:()=>false,timeoutMs:1000,solver,worker:{captchaAttempts:0},interstitialGraceMs:0});
 assert.equal(received.captchaUrl,captchaUrl);assert.equal(verified,true);
});
test('live redirected CAPTCHA takes precedence over stale iframe device-check src',async()=>{
 const {waitForPage}=require('./twocaptcha.cjs');let received;
 const stale='https://geo.captcha-delivery.com/interstitial/?cid=old';
 const solver=new CapSolver({proxyUrl});solver.solve=async args=>{received=args;return {name:'datadome',value:'V'.repeat(128)};};
 const page={evaluate:async fn=>fn.toString().includes('navigator')?input.userAgent:false,$$eval:async()=>[stale],frames:()=>[{url:()=>input.captchaUrl}],url:()=>input.websiteURL,reload:async()=>{},waitForFunction:async()=>{}};
 await waitForPage({page,context:{cookies:async()=>[],setCookie:async()=>{}},ready:()=>false,timeoutMs:1000,solver,worker:{captchaAttempts:0}});
 assert.equal(received.captchaUrl,input.captchaUrl);
});
test('transient device check is allowed to redirect before spending a solver task',async()=>{
 const {waitForPage}=require('./twocaptcha.cjs');let received,observations=0,solves=0;
 const transient='https://geo.captcha-delivery.com/interstitial/?cid=initial';
 const solver=new CapSolver({proxyUrl});solver.solve=async args=>{solves++;received=args;return {name:'datadome',value:'V'.repeat(128)};};
 const page={evaluate:async fn=>fn.toString().includes('navigator')?input.userAgent:false,$$eval:async()=>[transient],frames:()=>[{url:()=>++observations===1?transient:input.captchaUrl}],url:()=>input.websiteURL,reload:async()=>{},waitForFunction:async()=>{}};
 await waitForPage({page,context:{cookies:async()=>[],setCookie:async()=>{}},ready:()=>false,timeoutMs:2000,solver,worker:{captchaAttempts:0}});
 assert.equal(received.captchaUrl,input.captchaUrl);assert.equal(solves,1);assert.equal(observations,2);
});
test('CapSolver uses documented task shape, native UA, pinned credentials and UUID polling',async()=>{
 let time=0,reservations=0;const calls=[],logs=[],token='V'.repeat(128),id='61138bb6-19fb-11ec-a9c8-0242ac110006';
 const replies=[{errorId:0,status:'idle',taskId:id},{errorId:0,status:'processing'},{errorId:0,status:'ready',solution:{cookie:'datadome='+token+'; Domain=.autozone.com; Path=/; Secure'}}];
 const solver=new CapSolver({apiKey:'key-private',proxyUrl,budget:{reserve:()=>++reservations},now:()=>time,sleep:async ms=>{time+=ms;},fetchImpl:async(url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});return {ok:true,json:async()=>replies.shift()};},log:x=>logs.push(x)});
 const cookie=await solver.solve(input);
 assert.equal(cookie.value,token);assert.equal(reservations,1);assert.equal(time,2000);
 assert.deepEqual(calls[0],{url:'https://api.capsolver.com/createTask',body:{clientKey:'key-private',task:{type:'DatadomeSliderTask',proxy:'proxy.example:7000:user-session-fixed:private!',captchaUrl:input.captchaUrl,userAgent:input.userAgent}}});
 assert.equal(calls[1].body.taskId,id);assert.equal(calls[2].body.taskId,id);
 assert.equal(logs.some(x=>/key-private|private!|cid=test/.test(x)||x.includes(token)),false);
});
test('unsupported UA and ambiguous proxy credentials fail before any paid task',async()=>{
 let reserved=0;const solver=new CapSolver({apiKey:'key',proxyUrl,budget:{reserve:()=>reserved++},fetchImpl:()=>{throw Error('must not call');}});
 await assert.rejects(solver.solve({...input,userAgent:'fake-UA'}),{code:'CAPTCHA_USER_AGENT_UNSUPPORTED'});
 await assert.rejects(solver.solve({...input,captchaUrl:input.captchaUrl.replace('t=fe','t=bv')}),{code:'CAPTCHA_PROXY_REJECTED'});
 await assert.rejects(solver.forProxy('http://user:pass%3Aword@proxy.example:7000').solve(input),{code:'CAPTCHA_CONFIGURATION_INVALID'});
 assert.equal(reserved,0);
});
test('explicit provider selection never silently falls back or crosses keys',()=>{
 const env={TWOCAPTCHA_API_KEY:'two',CAPSOLVER_API_KEY:'cap',PARTS_PROXY_URL:proxyUrl};
 assert.equal(solverConfiguration(env).Solver,CapSolver);
 assert.equal(solverConfiguration(env).apiKey,'cap');
 assert.equal(solverConfiguration({...env,CAPTCHA_PROVIDER:'2captcha'}).Solver,TwoCaptcha);
 assert.equal(solverConfiguration({...env,CAPTCHA_PROVIDER:'2captcha'}).apiKey,'two');
 assert.equal(solverConfiguration({}),null);
 assert.throws(()=>solverConfiguration({CAPTCHA_PROVIDER:'capsolver'}),{code:'CAPTCHA_KEY_MISSING'});
 assert.throws(()=>solverConfiguration({CAPTCHA_PROVIDER:'https://other.example'}),{code:'CAPTCHA_CONFIGURATION_INVALID'});
});
test('store route solver preserves provider, shared budget and timing configuration',()=>{
 const budget={reserve(){}};const solver=new CapSolver({apiKey:'key',proxyUrl,budget,timeoutMs:20000,pollMs:1500});
 const route=solver.forProxy('http://another:secret@proxy.example:7000');
 assert.ok(route instanceof CapSolver);assert.equal(route.budget,budget);assert.equal(route.proxyUrl,'http://another:secret@proxy.example:7000');
 assert.equal(route.apiKey,'key');assert.equal(route.timeoutMs,20000);assert.equal(route.pollMs,1500);assert.equal(route.apiBase,'https://api.capsolver.com/');
});
