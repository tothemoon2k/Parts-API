const {Server,RequestError}=require('proxy-chain');
const crypto=require('node:crypto');
const DOMAINS=['autozone.com','captcha-delivery.com','datadome.co','2captcha.com'];
function targetAllowed(host,port,isHttp){return !isHttp&&port===443&&DOMAINS.some(d=>host===d||host.endsWith('.'+d));}
function authorization(user,password){
 if(!user||!password||password.length<32)throw Error('Strong relay credentials required');
 const hash=s=>crypto.createHash('sha256').update(s).digest(),expected=hash(user+'\0'+password);
 return ({username,password,hostname,port,isHttp})=>{
  if(!crypto.timingSafeEqual(hash(username+'\0'+password),expected))return {requestAuthentication:true};
  if(!targetAllowed(hostname.toLowerCase(),port,isHttp))throw new RequestError('Target not permitted',403);
  return {};
 };
}
if(require.main===module){
 const server=new Server({host:'0.0.0.0',port:Number(process.env.SOLVER_RELAY_PORT||3128),prepareRequestFunction:authorization(process.env.SOLVER_RELAY_USER,process.env.SOLVER_RELAY_PASSWORD)});
 server.server.maxConnections=50;
 server.listen().then(()=>console.log('Restricted solver relay listening'));
 process.on('SIGTERM',()=>server.close(true).then(()=>process.exit(0)));
}
module.exports={targetAllowed,authorization};
