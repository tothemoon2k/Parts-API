const fs=require('node:fs'),path=require('node:path');
const DOMAINS=new Set(['autozone.com','.autozone.com','www.autozone.com','.www.autozone.com']);
function verificationCookies(cookies,now=Date.now()){
 return cookies.filter(c=>c&&c.name==='datadome'&&DOMAINS.has(c.domain)&&c.path==='/'&&typeof c.value==='string'&&Buffer.byteLength(c.value)>=128&&Buffer.byteLength(c.value)<=512&&(!c.expires||c.expires===-1||c.expires*1000>now)).map(c=>({name:c.name,value:c.value,domain:c.domain,path:'/',secure:true,sameSite:'Lax',...(c.expires>0?{expires:c.expires}:{})}));
}
function loadSeed(file,identity,now=Date.now()){
 if(!fs.existsSync(file))return [];
 let saved;try{saved=JSON.parse(fs.readFileSync(file));}catch{return [];}
 if(saved.version!==1||!Number.isFinite(saved.createdAt)||saved.createdAt>now||now-saved.createdAt>12*3600000||!Array.isArray(saved.cookies))return [];
 if(['browserVersion','userAgent','egressIp'].some(k=>!identity[k]||saved[k]!==identity[k]))return [];
 return verificationCookies(saved.cookies,now);
}
function saveSeed(file,cookies,identity,now=Date.now()){
 const filtered=verificationCookies(cookies,now);
 if(!filtered.length)return [];
 fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
 fs.writeFileSync(file+'.tmp',JSON.stringify({version:1,createdAt:now,...identity,cookies:filtered}),{mode:0o600});fs.renameSync(file+'.tmp',file);
 return filtered;
}
module.exports={verificationCookies,loadSeed,saveSeed};
