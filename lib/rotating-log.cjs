const fs=require('node:fs'),path=require('node:path');
function rotatingLog(file,{maxBytes=10*1024*1024,copies=3}={}){
 fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
 return value=>{
  if(fs.existsSync(file)&&fs.statSync(file).size>=maxBytes){
   for(let i=copies;i>0;i--){const source=i===1?file:file+'.'+(i-1),target=file+'.'+i;if(fs.existsSync(source)){if(fs.existsSync(target))fs.unlinkSync(target);fs.renameSync(source,target);}}
  }
  fs.appendFileSync(file,String(value)+'\n',{mode:0o600});
 };
}
module.exports={rotatingLog};
