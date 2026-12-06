// Each browser context opens tunnels for many resource origins. Leaving idle
// tunnels open can exhaust the proxy subscription even with only18 inventory
// reads. Keep active traffic intact; retire tunnels after30s without traffic,
// longer than the10s lookup deadline. Chrome reconnects when it needs the origin.
function attachIdleTunnelCleanup(proxy,{idleTimeoutMs=30000}={}){
 if(!Number.isInteger(idleTimeoutMs)||idleTimeoutMs<=0)throw Error('PROXY_IDLE_TIMEOUT_INVALID');
 const metrics={active:0,peak:0,opened:0,idleClosed:0};
 proxy.on('tunnelConnectResponded',({socket})=>{
  metrics.active++;metrics.opened++;metrics.peak=Math.max(metrics.peak,metrics.active);
  socket.once('close',()=>{metrics.active--;});
  socket.setTimeout(idleTimeoutMs);
  socket.once('timeout',()=>{if(!socket.destroyed){metrics.idleClosed++;socket.destroy();}});
 });
 return metrics;
}
module.exports={attachIdleTunnelCleanup};
