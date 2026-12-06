const test = require('node:test'), assert = require('node:assert/strict');
const { readStoreCatalog } = require('./catalog-coverage.cjs');
const item = (id, positionId) => ({ itemId: String(id), positionId, productDetailsPageUrl: '/part/' + id });
const page = (total, records) => ({ productShelfResults: { totalNumberOfRecords: total, skuRecords: records } });
function read(responses) {
  return readStoreCatalog({ storeNumber: '121', pageSize: 2, pageUrl: n => n, request: async n => responses[n - 1] });
}
test('all pages contribute candidates including the final partial page', async () => {
  const r = await read([page(3, [item(1), item(2)]), page(3, [item(3)])]);
  assert.deepEqual(r.records.map(x => x.itemId), ['1', '2', '3']);
});
test('duplicate pages cannot hide an omitted candidate behind a matching count', async () => {
  await assert.rejects(read([page(4, [item(1), item(2)]), page(4, [item(1), item(2)])]), /Duplicate/);
});
test('changing totals during pagination cannot be called exhaustive', async () => {
  await assert.rejects(read([page(3, [item(1), item(2)]), page(4, [item(3), item(4)])]), /changed during pagination/);
});
test('truncated pages fail and position variants remain distinct', async () => {
  await assert.rejects(read([page(3, [item(1)]), page(3, [item(3)])]), /count mismatch/);
  const r = await read([page(2, [item(1, 'front'), item(1, 'rear')])]);
  assert.equal(r.records.length, 2);
});
test('explicit empty catalog is valid but missing identities are not', async () => {
  assert.equal((await read([page(0, [])])).totalRecords, 0);
  await assert.rejects(read([page(1, [{ productDetailsPageUrl: '/part' }])]), /usable SKU/);
});
test('retailer variants with distinct unique IDs are preserved even with the same SKU and position', async()=>{
 const records=[{...item(1),uniqueId:'brand-A'},{...item(1),uniqueId:'brand-B'}];
 assert.equal((await read([page(2,records)])).records.length,2);
 await assert.rejects(read([page(2,[records[0],records[0]])]),/Duplicate/);
});
