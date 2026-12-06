const {catalogKey}=require('./fitment-evidence.cjs');
async function readStoreCatalog({ storeNumber, request, pageUrl, pageSize = 24 }) {
  const records = [], seen = new Set();
  let totalRecords, pages;
  for (let page = 1; page === 1 || page <= pages; page++) {
    const response = await request(pageUrl(page), `catalog-${storeNumber}-page-${page}`);
    const shelf = response?.productShelfResults;
    if (!shelf || !Array.isArray(shelf.skuRecords) || !Number.isInteger(shelf.totalNumberOfRecords) || shelf.totalNumberOfRecords < 0) {
      throw Error('Invalid catalog response');
    }
    if (page === 1) {
      totalRecords = shelf.totalNumberOfRecords;
      pages = Math.ceil(totalRecords / pageSize);
    } else if (shelf.totalNumberOfRecords !== totalRecords) {
      throw Error('Catalog changed during pagination; completeness cannot be established');
    }
    const expectedCount = Math.min(pageSize, Math.max(0, totalRecords - (page - 1) * pageSize));
    if (shelf.skuRecords.length !== expectedCount) throw Error('Catalog page count mismatch');
    for (const row of shelf.skuRecords) {
      if (!row || !['string', 'number'].includes(typeof row.itemId) || !String(row.itemId).trim() || typeof row.productDetailsPageUrl !== 'string' || !row.productDetailsPageUrl.startsWith('/')) {
        throw Error('Catalog record has no usable SKU or details URL');
      }
      const key = catalogKey(row);
      if (seen.has(key)) throw Error('Duplicate catalog record; another candidate may be omitted');
      seen.add(key);
      records.push(row);
    }
  }
  return { storeNumber, totalRecords, pages, records };
}
module.exports = { readStoreCatalog };
