const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {once}=require('node:events');
const {Server}=require('proxy-chain');
const {attachIdleTunnelCleanup}=require('./proxy-lifecycle.cjs');
test('real CONNECT tunnel survives active traffic and releases upstream capacity when idle',async t=>{
 const sockets=new Set(),upstream=http.createServer();
 upstream.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
 upstream.on('connect',(_request,socket)=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');socket.on('data',data=>socket.write(data));});
 await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
 const proxy=new Server({host:'127.0.0.1',port:0,prepareRequestFunction:()=>({upstreamProxyUrl:'http://127.0.0.1:'+upstream.address().port})});
 const metrics=attachIdleTunnelCleanup(proxy,{idleTimeoutMs:200});await proxy.listen();
 let socket;t.after(async()=>{socket?.destroy();await proxy.close(true);for(const s of sockets)s.destroy();await new Promise(resolve=>upstream.close(resolve));});
 const request=http.request({hostname:'127.0.0.1',port:proxy.port,method:'CONNECT',path:'fixture.invalid:443',agent:false});
 const connected=once(request,'connect');request.end();[,socket]=await connected;
 for(let i=0;i<6;i++){const received=once(socket,'data');socket.write('activity-'+i);assert.equal((await received)[0].toString(),'activity-'+i);await new Promise(r=>setTimeout(r,50));}
 assert.equal(metrics.active,1);assert.equal(metrics.idleClosed,0);
 socket.resume();await once(socket,'close',{signal:AbortSignal.timeout(2000)});
 assert.equal(metrics.active,0);assert.equal(metrics.idleClosed,1);assert.equal(metrics.peak,1);
});
test('invalid idle timeout is rejected before attaching lifecycle handlers',()=>{
 for(const idleTimeoutMs of [0,-1,NaN,1.5])assert.throws(()=>attachIdleTunnelCleanup(null,{idleTimeoutMs}),/PROXY_IDLE_TIMEOUT_INVALID/);
});
