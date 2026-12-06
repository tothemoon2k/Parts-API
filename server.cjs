const {Runtime}=require('./runtime.cjs');
const {createServer}=require('./http.cjs');
const {rotatingLog}=require('./lib/rotating-log.cjs');
const log=process.env.PARTS_LOG_FILE?rotatingLog(process.env.PARTS_LOG_FILE):console.log;
const fs=require('node:fs');
const runtime=new Runtime({log});
const server=createServer({runtime,token:process.env.PARTS_API_TOKEN,log});
server.requestTimeout=15000;server.headersTimeout=10000;
server.listen(Number(process.env.PORT||8080),process.env.BIND_ADDRESS||'127.0.0.1',()=>{console.log(JSON.stringify({event:'listening'}));runtime.start();});
let ingress;
if(process.env.PARTS_INGRESS_HOST){
 ingress=createServer({runtime,token:process.env.PARTS_API_TOKEN,log,customerOnly:true,tls:{...(process.env.PARTS_TLS_PFX?{pfx:fs.readFileSync(process.env.PARTS_TLS_PFX),passphrase:fs.readFileSync(process.env.PARTS_TLS_PASSPHRASE_FILE,'utf8').trim()}:{key:fs.readFileSync(process.env.PARTS_TLS_KEY),cert:fs.readFileSync(process.env.PARTS_TLS_CERT)}),minVersion:'TLSv1.2'}});
 ingress.requestTimeout=15000;ingress.headersTimeout=10000;
 ingress.listen(Number(process.env.PARTS_INGRESS_PORT||8443),process.env.PARTS_INGRESS_HOST);
}
let closing=false;
async function stop(){if(closing)return;closing=true;server.close();ingress?.close();try{await runtime.close();}finally{process.exit(0);}}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
