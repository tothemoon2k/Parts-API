const {categories}=require('./component-catalog.json');
const {normalizeComponent}=require('./component-intent.cjs');
const VERIFIED_COMPONENTS=Object.fromEntries(Object.entries(categories).map(([key,value])=>[normalizeComponent(key),value]));
function candidates(response){
 const sr=response?.searchResults||{};
 return [sr.skuRecord,...(sr.skuRecords||[]),...(sr.visualCategories||[]),...(sr.partTypeRecords||[])].filter(Boolean).map(row=>({id:row.partGroupId,name:row.partGroupName||row.skuTaxonomyName||row.partTypeName||row.taxonomyPath?.split('/').filter(Boolean).at(-1)?.replaceAll('-',' '),taxonomyPath:row.taxonomyPath}));
}
function selectCategory(term,rows){
 const wanted=normalizeComponent(term);
 const matches=new Map(rows.filter(r=>r.id&&r.name&&[r.name,r.taxonomyPath?.split('/').filter(Boolean).at(-1)].some(n=>normalizeComponent(n)===wanted)).map(r=>[String(r.id),r]));
 if(matches.size===1)return {...matches.values().next().value,id:String(matches.keys().next().value),mappingSource:'live retailer category resolution'};
 throw Object.assign(Error('Cannot resolve a unique retailer category for '+term),{code:'COMPONENT_AMBIGUOUS',suggestions:[...new Set(rows.map(r=>r.name).filter(Boolean))].slice(0,8)});
}
function validateDiscoveredCategory(input,response){return selectCategory(input,candidates(response));}
async function resolveCategory(intent,{request,endpoint,vehicle}){
 if(intent.category)return intent.category;
 const response=await request(endpoint('/sls/b2c/product-discovery-browse-search-data/v2/products/search',{}),'component-search-'+intent.id,{
  method:'POST',body:JSON.stringify({country:'USA',customerType:'B2C',salesChannel:'ECOMM',preview:false,storeId:121,ignoreVehicleSpecificProductsCheck:false,searchText:intent.searchTerm,pageNumber:1,recordsPerPage:24,baseVehicle:vehicle.base,vehicleQuestions:vehicle.questionIds})
 });
 if(response.redirectUrl){
  const url=new URL(response.redirectUrl,'https://www.autozone.com');
  if(url.origin!=='https://www.autozone.com')throw Object.assign(Error('Unexpected retailer category redirect'),{code:'COMPONENT_AMBIGUOUS'});
  const page=await request(endpoint('/sls/b2c/product-discovery-seo-data-bs/v3/page-types',{country:'USA',preview:false,canonicalPath:url.pathname}),'component-category-'+intent.id);
  const row=page?.acesPageTypeResult;
  if(row?.pageType==='ProductShelf')return selectCategory(intent.searchTerm,[{id:row.catalogId,name:row.catalogName,taxonomyPath:row.taxonomyPath}]);
 }
 return selectCategory(intent.searchTerm,candidates(response));
}
module.exports={VERIFIED_COMPONENTS,normalizeComponent,validateDiscoveredCategory,resolveCategory};
