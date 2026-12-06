const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { client } = require('./autozone-api.cjs');
function fixture(t, evaluate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autozone-api-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { api: client({ run: { dir }, page: { evaluate } }), dir };
}
test('browser timeout is captured and quarantines potentially pending requests', async t => {
  let calls = 0;
  const { api, dir } = fixture(t, async () => { calls++; throw Error('Runtime.callFunctionOn timed out'); });
  const r = await api.request('/test');
  assert.equal(r.code, 'BROWSER_TRANSPORT_FAILED');assert.equal(api.unavailable, true);assert.equal(api.blocked, false);
  await assert.rejects(api.request('/next'), /transport uncertain/);assert.equal(calls, 1);
  const capture = JSON.parse(fs.readFileSync(path.join(dir, 'api-probes.jsonl'), 'utf8'));
  assert.equal(capture.response.code, 'BROWSER_TRANSPORT_FAILED');
});
test('network errors quarantine without falsely claiming a retailer challenge', async t => {
  const { api } = fixture(t, async () => ({ error: 'Failed to fetch' }));
  await api.request('/test');assert.equal(api.unavailable, true);assert.equal(api.blocked, false);
});
test('retailer challenge blocks later requests', async t => {
  let calls = 0;
  const { api } = fixture(t, async () => { calls++; return { status: 403, data: {} }; });
  await api.request('/test');assert.equal(api.blocked, true);
  await assert.rejects(api.request('/next'), /Session blocked/);assert.equal(calls, 1);
});
test('successful empty store-selection response remains usable', async t => {
  const { api } = fixture(t, async () => ({ status: 200, data: '' }));
  await api.request('/test');assert.equal(api.blocked, false);assert.equal(api.unavailable, false);
});
test('new client wrappers cannot clear a challenged page',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'autozone-health-test-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let calls=0;const page={evaluate:async()=>{calls++;return {status:403,data:{}};}};
 const first=client({page,run:{dir}}),existing=client({page,run:{dir}});
 await first.request('/test');
 const later=client({page,run:{dir}});
 assert.equal(existing.blocked,true);assert.equal(later.blocked,true);
 await assert.rejects(existing.request('/next'),/Session blocked/);await assert.rejects(later.request('/next'),/Session blocked/);assert.equal(calls,1);
});
test('transport quarantine also survives client replacement',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'autozone-health-test-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const page={evaluate:async()=>({error:'Failed to fetch'})};
 await client({page,run:{dir}}).request('/test');
 const later=client({page,run:{dir}});assert.equal(later.unavailable,true);await assert.rejects(later.request('/next'),/transport uncertain/);
});
