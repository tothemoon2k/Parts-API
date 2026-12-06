// Independent HTTPS controls: this is transport evidence, not an inventory test.
const fs=require('node:fs'),crypto=require('node:crypto');
const {isIP}=require('node:net');
const {ProxyAgent,fetch}=require('undici');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex').slice(0,12);
async function main(){
 const [configFile,outputFile]=process.argv.slice(2);
 if(!configFile||!outputFile)throw Error('Usage: benchmark-proxy.cjs PRIVATE_CONFIG PRIVATE_REPORT');
 const raw=fs.readFileSync(configFile,'utf8').replace(/^\uFEFF/,'');
 const config=raw.trim().startsWith('{')?JSON.parse(raw):Object.fromEntries(raw.split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1).trim()];}));
 const proxy=new URL(config.ISP_PROXY_URL||config.PARTS_PROXY_URL);
 if(!['http:','https:'].includes(proxy.protocol))throw Error('PROXY_CONFIGURATION_INVALID');
 const report={startedAt:new Date().toISOString(),scope:'Independent HTTPS controls; no AutoZone requests',gateway:proxy.hostname,port:proxy.port,rounds:[]};
 const save=()=>fs.writeFileSync(outputFile,JSON.stringify(report,null,2),{mode:0o600});
 for(let round=1;round<=3;round++){
  const agent=new ProxyAgent({uri:proxy.href,connections:18});
  try{
   for(const target of ['https://api.ipify.org?format=json','https://example.com/']){
    const started=performance.now();
    const rows=await Promise.all(Array.from({length:18},async()=>{
     const began=performance.now();
     try{
      const response=await fetch(target,{dispatcher:agent,signal:AbortSignal.timeout(10000)}),body=await response.text();
      let valid=false,exitHash;
      if(target.includes('ipify')){let data;try{data=JSON.parse(body);}catch{}if(isIP(data?.ip||'')){valid=true;exitHash=hash(data.ip);}}
      else valid=body.includes('Example Domain');
      return {status:response.status,valid:response.status===200&&valid,exitHash,elapsedMs:Math.round(performance.now()-began)};
     }catch(e){return {valid:false,error:/^[A-Z_0-9]+$/.test(e.cause?.code||'')?e.cause.code:e.name,elapsedMs:Math.round(performance.now()-began)};}
    }));
    const phase={round,target:new URL(target).hostname,wallMs:Math.round(performance.now()-started),successes:rows.filter(r=>r.valid).length,requests:rows.length,exitHashes:[...new Set(rows.map(r=>r.exitHash).filter(Boolean))],rows};
    report.rounds.push(phase);save();const {rows:details,...summary}=phase;console.log(JSON.stringify(summary));
    if(!phase.successes){report.stoppedAfterFailedControl=true;report.stable=false;save();process.exitCode=1;return;}
   }
  }finally{await agent.destroy();}
 }
 report.completedAt=new Date().toISOString();report.successes=report.rounds.reduce((n,p)=>n+p.successes,0);report.requests=report.rounds.reduce((n,p)=>n+p.requests,0);report.exitHashes=[...new Set(report.rounds.flatMap(p=>p.exitHashes))];report.stable=report.successes===report.requests&&report.exitHashes.length===1;save();
 console.log(JSON.stringify({complete:true,successes:report.successes,requests:report.requests,exitHashes:report.exitHashes,stable:report.stable}));
 if(!report.stable)process.exitCode=1;
}
main().catch(()=>{console.error('Proxy benchmark failed; inspect private configuration and connection.');process.exitCode=1;});
