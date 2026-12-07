const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const{RecoveryBudget}=require('../lib/retailers/oreilly/recovery-budget.cjs');
test('recovery attempts survive restart and expire on a rolling window',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'oreilly-budget-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'budget.json');
 const a=new RecoveryBudget(file,{windowMs:1000});assert.equal(a.reserve(1000),true);assert.equal(a.reserve(1200),true);
 const b=new RecoveryBudget(file,{windowMs:1000});assert.equal(b.reserve(1300),true);assert.equal(b.reserve(1400),false);assert.equal(b.status(1400).nextAllowedAt,2000);assert.equal(b.reserve(2000),true);assert.equal(b.status(2000).remaining,0);
});
test('corrupt or unwritable budget state fails closed',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'oreilly-budget-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'state');fs.writeFileSync(file,'broken');assert.throws(()=>new RecoveryBudget(file).reserve(1000),/BUDGET_UNAVAILABLE/);assert.throws(()=>new RecoveryBudget(path.join(file,'child')).reserve(1000),/BUDGET_UNAVAILABLE/);
});
