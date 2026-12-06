const {Runtime}=require('./runtime.cjs');
const {createServer}=require('./http.cjs');
const runtime=new Runtime();
const server=createServer({runtime,token:process.env.PARTS_API_TOKEN});
server.requestTimeout=15000;server.headersTimeout=10000;
server.listen(Number(process.env.PORT||8080),process.env.BIND_ADDRESS||'127.0.0.1',()=>{console.log(JSON.stringify({event:'listening'}));runtime.start();});
let closing=false;
async function stop(){if(closing)return;closing=true;server.close();try{await runtime.close();}finally{process.exit(0);}}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
