const fs=require('node:fs'),path=require('node:path');
function error(){return Object.assign(Error('OREILLY_RECOVERY_BUDGET_UNAVAILABLE'),{code:'OREILLY_RECOVERY_BUDGET_UNAVAILABLE'});}
// Private, single-process state. A Node restart must not reset preparation limits.
class RecoveryBudget{
 constructor(file,{limit=3,windowMs=3600000}={}){
  if(!file||!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(windowMs)||windowMs<1000)throw error();
  this.file=file;this.limit=limit;this.windowMs=windowMs;
 }
 status(now){
  try{const data=fs.existsSync(this.file)?JSON.parse(fs.readFileSync(this.file,'utf8')):{attempts:[]};
   if(!Array.isArray(data.attempts)||data.attempts.some(t=>!Number.isSafeInteger(t)||t<0))throw error();
   const attempts=data.attempts.filter(t=>t>now-this.windowMs).sort((a,b)=>a-b);
   return {attempts,remaining:Math.max(0,this.limit-attempts.length),nextAllowedAt:attempts.length>=this.limit?attempts[attempts.length-this.limit]+this.windowMs:now};
  }catch{throw error();}
 }
 reserve(now){const state=this.status(now);if(!state.remaining)return false;
  try{fs.mkdirSync(path.dirname(this.file),{recursive:true});const temp=this.file+'.tmp';fs.writeFileSync(temp,JSON.stringify({attempts:[...state.attempts,now]}),{mode:0o600});fs.renameSync(temp,this.file);return true;}catch{throw error();}
 }
}
module.exports={RecoveryBudget};
