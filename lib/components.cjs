const VERIFIED_COMPONENTS={
  alternator:{id:'2412',name:'Alternator'},
  'spark plug':{id:'azpg4514',name:'Spark Plug'},
  battery:{id:'2476',name:'Battery'},
  'ball joint':{id:'azpg2448',name:'Ball Joint'},
};
function normalizeComponent(value){
  return String(value||'').trim().toLowerCase().replace(/[-_]/g,' ').replace(/\s+/g,' ').replace(/batteries$/,'battery').replace(/s$/,'');
}
function validateDiscoveredCategory(input,response){
  const sku=response?.searchResults?.skuRecord,leaf=sku?.taxonomyPath?.split('/').filter(Boolean).at(-1);
  if(!sku?.partGroupId||!leaf||normalizeComponent(input)!==normalizeComponent(leaf)){
    const e=Error(`Component is ambiguous or unsupported: ${input}${leaf?`; retailer suggested ${leaf.replaceAll('-',' ')}`:''}`);e.code='COMPONENT_AMBIGUOUS';throw e;
  }
  return {id:String(sku.partGroupId),name:leaf.replaceAll('-',' '),mappingSource:'live retailer taxonomy with exact component-name match'};
}
module.exports={VERIFIED_COMPONENTS,normalizeComponent,validateDiscoveredCategory};
