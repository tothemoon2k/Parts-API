// Run only after String enables the AutoZone integration for the supplied key.
const fs=require('node:fs'),path=require('node:path');
const {lookup}=require('../lib/lookup-core.cjs');
const {createStringInventoryProvider}=require('../lib/string-inventory-provider.cjs');
async function main(){
 const [plate,state,component]=process.argv.slice(2);
 if(!plate||!state||!component)throw Error('Usage: benchmark-string.cjs PLATE STATE COMPONENT');
 if(!process.env.STRING_API_KEY)throw Error('Set STRING_API_KEY privately first');
 const root=path.resolve(__dirname,'../.context/parts-windows/string-'+Date.now());fs.mkdirSync(root,{recursive:true,mode:0o700});
 const provider=createStringInventoryProvider({apiKey:process.env.STRING_API_KEY,capture:r=>fs.appendFileSync(path.join(root,'inventory-responses.jsonl'),JSON.stringify(r)+'\n',{mode:0o600})});
 const t=performance.now();
 const result=await lookup({plate,state,component},{inventoryProvider:provider,concurrency:18,timeoutMs:9500});
 const serialized=JSON.stringify(result),received=JSON.parse(serialized),elapsedMs=performance.now()-t;
 fs.writeFileSync(path.join(root,'result.json'),serialized,{mode:0o600});
 const summary={dataComplete:received.dataComplete===true,inventoryComplete:received.inventoryComplete,stores:received.stores?.length,parts:received.parts.length,inventoryCells:received.inventory.length,elapsedMs,underTenSeconds:elapsedMs<10000,errors:received.errors,providerFreshnessVerified:false,goalAchieved:false};
 fs.writeFileSync(path.join(root,'summary.json'),JSON.stringify(summary,null,2),{mode:0o600});console.log(JSON.stringify(summary,null,2));
 process.exitCode=summary.dataComplete&&summary.underTenSeconds?0:1;
}
main().catch(()=>{console.error('Benchmark failed; verify the required input, private key and service access.');process.exitCode=1;});
