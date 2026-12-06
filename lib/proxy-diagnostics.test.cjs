const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {attachDiagnostics,classifyProxyError,proxyFailureCode}=require('./proxy-diagnostics.cjs');
test('preserves upstream error status without leaking response headers or credentials',()=>{
 const server=new EventEmitter(),events=attachDiagnostics(server);
 server.emit('tunnelConnectFailed',{response:{statusCode:502,headers:{authorization:'SECRET'}},customTag:{targetHost:'www.autozone.com'},socket:{password:'SECRET'},upstreamProxyUrl:'http://user:SECRET@proxy'});
 assert.equal(events[0].upstreamStatus,502);assert.equal(events[0].targetHost,'www.autozone.com');assert.equal(events[0].kind,'tunnel_failed');assert.equal(JSON.stringify(events).includes('SECRET'),false);
 server.emit('tunnelConnectResponded',{response:{statusCode:200},customTag:{targetHost:'ip.decodo.com'}});assert.equal(events[1].kind,'tunnel_opened');
});
test('classifies documented provider causes while dropping raw message text',()=>{
 assert.equal(classifyProxyError({'x-error-message':'Bad gateway. The session has failed. Please start a new session and try again.'}),'session_failed');
 assert.equal(classifyProxyError({'x-error-message':'SECRET username/password'}),'unclassified_provider_error');
 assert.equal(classifyProxyError({}),null);
});

test('traffic exhaustion is distinguished from a retailer block and credentials failure',()=>{const server=new EventEmitter(),events=attachDiagnostics(server);server.emit('tunnelConnectFailed',{response:{statusCode:407,headers:{'x-error-message':"Access denied. You've reached your current traffic limit. Please contact support or your account manager to review or adjust your limit."}}});assert.equal(proxyFailureCode(events),'PROXY_TRAFFIC_LIMIT');assert.equal(proxyFailureCode([]),null);assert.equal(proxyFailureCode([{kind:'tunnel_failed',providerError:'authentication_failed'}]),'PROXY_AUTHENTICATION_FAILED');assert.equal(proxyFailureCode([{kind:'tunnel_failed',providerError:'exit_unavailable'}]),'PROXY_EXIT_UNAVAILABLE');assert.equal(JSON.stringify(events).includes('Please contact'),false);});

test('expired locked exits and sessions are actionable, while transient timeouts remain distinct',()=>{
 assert.equal(proxyFailureCode([{kind:'tunnel_failed',providerError:'session_failed'}]),'PROXY_SESSION_FAILED');
 assert.equal(proxyFailureCode([{kind:'tunnel_failed',providerError:'timeout'}]),null);
});
test('socket diagnostics retain only error codes and preserve the original logger',()=>{
 const server=new EventEmitter(),logged=[];server.log=function(...args){assert.equal(this,server);logged.push(args);};
 const events=attachDiagnostics(server);
 server.log(1,'Failed to connect to upstream proxy: Error: connect ECONNREFUSED http://user:SECRET@proxy');
 server.log(1,'Unrelated SECRET message');
 assert.equal(events.length,1);assert.equal(events[0].code,'ECONNREFUSED');assert.equal(events[0].kind,'upstream_transport_error');
 assert.equal(JSON.stringify(events).includes('SECRET'),false);assert.equal(logged.length,2);
});
test('proxy CONNECT429 is classified separately from a destination CAPTCHA',()=>{
 assert.equal(proxyFailureCode([{kind:'tunnel_failed',upstreamStatus:429,providerError:null}]),'PROXY_RATE_LIMITED');
 assert.equal(proxyFailureCode([{kind:'tunnel_opened',upstreamStatus:200}]),null);
});
