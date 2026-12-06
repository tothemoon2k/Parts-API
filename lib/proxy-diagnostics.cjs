function classifyProxyError(headers={}){
 const message=String(headers['x-error-message']||'').slice(0,2000);
 const rules=[[/session has failed/i,'session_failed'],[/suitable exit node/i,'exit_unavailable'],[/connection to the client was interrupted/i,'connection_interrupted'],[/routing your request/i,'routing_error'],[/restricted target/i,'target_restricted'],[/restricted parameter/i,'parameter_restricted'],[/traffic limit/i,'traffic_limit'],[/couldn.t log you in/i,'authentication_failed'],[/timed out|timeout|reach the destination/i,'timeout'],[/invalid.*response|unexpected.*response/i,'invalid_destination_response']];
 return rules.find(([pattern])=>pattern.test(message))?.[1]||(message?'unclassified_provider_error':null);
}
function attachDiagnostics(server){
 const events=[];
 const record=(kind,e)=>{
  // Deliberate allowlist: never serialize the raw response, socket, headers,
  // upstream URL, proxy credentials or target query string.
  events.push({at:new Date().toISOString(),kind,upstreamStatus:e.response?.statusCode,providerError:classifyProxyError(e.response?.headers),targetHost:e.customTag?.targetHost});
  if(events.length>2000)events.shift();
 };
 server.on('tunnelConnectFailed',e=>record('tunnel_failed',e));
 server.on('tunnelConnectResponded',e=>record('tunnel_opened',e));
 // proxy-chain 3 emits HTTP CONNECT rejections, but reports socket failures
 // through its logger only. Capture just the error code, never the raw stack
 // (which can contain the authenticated upstream URL).
 if(typeof server.log==='function'){
  const original=server.log;
  server.log=function(id,message,...args){
   if(typeof message==='string'&&message.startsWith('Failed to connect to upstream proxy:')){
    events.push({at:new Date().toISOString(),kind:'upstream_transport_error',code:message.match(/\b(E[A-Z_]{2,})\b/)?.[1]||'UNKNOWN'});
    if(events.length>2000)events.shift();
   }
   return original.call(this,id,message,...args);
  };
 }
 return events;
}
function proxyFailureCode(events=[]){
 const codes={traffic_limit:'PROXY_TRAFFIC_LIMIT',authentication_failed:'PROXY_AUTHENTICATION_FAILED',exit_unavailable:'PROXY_EXIT_UNAVAILABLE',session_failed:'PROXY_SESSION_FAILED'};
 const event=events.findLast(e=>e.kind==='tunnel_failed'&&(codes[e.providerError]||e.upstreamStatus===429));
 return codes[event?.providerError]||(event?.upstreamStatus===429?'PROXY_RATE_LIMITED':null);
}
module.exports={attachDiagnostics,classifyProxyError,proxyFailureCode};
