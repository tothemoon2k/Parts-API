const cheerio=require('cheerio');
const JSON5=require('json5');
const ORIGIN='https://www.oreillyauto.com';
function isChallengeContent(text){return typeof text==='string'&&!/window\._ost\s*=/.test(text)&&(/akamai-(?:protected-by|logo-sec-abc)/i.test(text)||/"cpr_chlge"\s*:\s*"?true/.test(text));}
function failure(code){return Object.assign(new Error(code),{code});}
function value(source,pattern,{required=false}={}){
 const match=source.match(pattern);
 if(!match){if(required)throw failure('OREILLY_SOURCE_FIELD_MISSING');return null;}
 try{return JSON5.parse(match[1].trim().replace(/;\s*$/,''));}catch{throw failure('OREILLY_SOURCE_DATA_INVALID');}
}
function stateFromHtml(html){
 const $=cheerio.load(html);
 const source=$('script').toArray().map(e=>$(e).text()).find(s=>/^\s*window\._ost\s*=/.test(s));
 if(!source)throw failure((isChallengeContent(html)||/Access Denied|captcha/i.test(html))?'UPSTREAM_BLOCKED':'OREILLY_PAGE_STATE_MISSING');
 const state=value(source,/window\._ost\s*=\s*([\s\S]+)/,{required:true});
 if(!state.selectedStore?.id)throw failure('OREILLY_STORE_UNVERIFIED');
 return {$,state};
}
function globalValue(source,name,required=false){return value(source,new RegExp('window\\._ost\\.'+name+'\\s*=\\s*([^\\n]+)'),{required});}
function partValue(source,name,required=false){return value(source,new RegExp('window\\[`_\\$\\{broadleafProductId\\}_'+name+'`\\]\\s*=\\s*([^\\n]+)'),{required});}
function identity({lineCode,itemNumber}={}){if(!lineCode||!itemNumber)throw failure('OREILLY_PART_ID_MISSING');return `${lineCode}|${itemNumber}`;}
function parseCatalog(html,{storeId,vehicleId}={}){
 const {$,state}=stateFromHtml(html);
 if(storeId&&String(state.selectedStore.id)!==String(storeId))throw failure('OREILLY_STORE_MISMATCH');
 if(vehicleId&&state.selectedVehicle?.vehicleId!==vehicleId)throw failure('OREILLY_VEHICLE_MISMATCH');
 const source=$('script').toArray().map(e=>$(e).text()).join('\n');
 const total=globalValue(source,'totalResults',true),totalPages=globalValue(source,'totalPages',true);
 if(!Number.isInteger(total)||total<0||!Number.isInteger(totalPages)||totalPages<0)throw failure('OREILLY_PAGINATION_UNVERIFIED');
 const parts=$('article.js-product').toArray().map(e=>{
  const el=$(e),script=el.find('script').toArray().map(n=>$(n).text()).join('\n');
  const productId=value(script,/var broadleafProductId\s*=\s*(\d+)/,{required:true});
  const pair=partValue(script,'lineCodeItemNumber',true);
  const price=partValue(script,'pricing',true);
  if(String(price.storeId)!==String(state.selectedStore.id))throw failure('OREILLY_PRICE_STORE_MISMATCH');
  const href=el.find('a.js-product-link').attr('href');if(!href)throw failure('OREILLY_PART_URL_MISSING');
  const url=new URL(href,ORIGIN);url.search='';url.hash='';
  if(url.origin!==ORIGIN)throw failure('OREILLY_PART_URL_INVALID');
  return {retailer:'oreilly',sku:String(productId),key:identity(pair),...pair,name:partValue(script,'name',true).trim(),productUrl:url.href,
   image:partValue(script,'primaryImage'),fitment:partValue(script,'fitDescription')||[],price,availability:{availPickup:partValue(script,'availPickup'),inStoreNow:partValue(script,'inStoreNow')}};
 });
 if(new Set(parts.map(p=>p.key)).size!==parts.length)throw failure('OREILLY_DUPLICATE_PART');
 if(total>0&&parts.length===0||parts.length>total)throw failure('OREILLY_CATALOG_INCOMPLETE');
 return {storeId:String(state.selectedStore.id),vehicle:state.selectedVehicle,total,totalPages,parts,sourceUrl:state.session?.url??null};
}
function parseDetails(html,{key,vehicleId}={}){
 const {$,state}=stateFromHtml(html);if(vehicleId&&state.selectedVehicle?.vehicleId!==vehicleId)throw failure('OREILLY_VEHICLE_MISMATCH');
 const source=$('script').toArray().map(e=>$(e).text()).join('\n');
 const pair=globalValue(source,'lineCodeItemNumber',true);if(key&&identity(pair)!==key)throw failure('OREILLY_DETAIL_PART_MISMATCH');
 const attributes=globalValue(source,'epcAttributesSorted',true);
 const universal=globalValue(source,'isProductUniversal')===true;
 const rawFits=globalValue(source,'applicationFitDetailsRemade',true);
 const fits=universal&&rawFits===null?[]:rawFits;
 if(!Array.isArray(attributes)||!Array.isArray(fits))throw failure('OREILLY_DETAILS_INCOMPLETE');
 const schemas=$('script[type="application/ld+json"]').toArray().flatMap(el=>{try{const d=JSON.parse($(el).text());return Array.isArray(d)?d:[d];}catch{return [];}});
 const product=schemas.find(d=>d['@type']==='Product'&&d.mpn===pair.itemNumber);
 const brand=typeof product?.brand==='string'?product.brand:product?.brand?.name??null;
 const manufacturer=typeof product?.manufacturer==='string'?product.manufacturer:product?.manufacturer?.name??null;
 const saleUnit=$('product-pricing').attr('data-unit-of-measure')||null;
 let warranty=null;try{warranty=JSON.parse($('product-details').attr('data-warranty-data')||'null');}catch{}

 return {key:identity(pair),name:globalValue(source,'name',true),description:globalValue(source,'description'),brandInformation:globalValue(source,'brandInformation'),
  images:[globalValue(source,'primaryImage'),...(globalValue(source,'altImages')||[])].filter(Boolean),
  specifications:attributes.map(a=>({name:a.attributeKey?.description??null,value:a.attributeValue?.description??null})),
  fitment:fits,universal,documents:globalValue(source,'productDocumentMediaRemade')||[],price:globalValue(source,'pricing',true),brand,manufacturer,saleUnit,warranty,
  // Neither per-car quantity nor an order-quantity input is a stock count.
  quantity:null,quantitySource:null};
}
// Nearby entries do not validate the requested quantity. Even selectedStore
// returned true for 999 alternators in live controls. These flags alone can
// confirm only one unit. Multi-unit confirmation comes from the separately
// validated guest-cart source, never from this generic availability endpoint.
function parseAvailability(data,{part,storeId,requestedQuantity,observedAt=new Date().toISOString()}){
 if(!Number.isSafeInteger(requestedQuantity)||requestedQuantity<1)throw failure('OREILLY_QUANTITY_INVALID');
 const entry=data?.selectedStore;
 if(String(entry?.storeData?.id)!==String(storeId))throw failure('OREILLY_STORE_MISMATCH');
 const a=entry.pickupAvailability;
 if(typeof a?.inStoreNow!=='boolean'||typeof a?.availPickup!=='boolean')throw failure('OREILLY_AVAILABILITY_UNKNOWN');
 return {retailer:'oreilly',key:part.key,sku:part.sku,partNumber:part.itemNumber,lineCode:part.lineCode,storeId:String(storeId),
  requestedQuantity,requestedQuantityUnit:'retailer_sale_unit',canFulfillNow:requestedQuantity===1?a.inStoreNow:null,
  reportedInStoreNow:a.inStoreNow,quantityVerified:requestedQuantity===1,
  pickupAvailable:a.availPickup,pickupTime:a.pickupTime??null,quantity:null,quantitySource:null,
  fulfillmentSource:requestedQuantity===1?'retailer_single_unit_availability':null,observedAt};
}
function assessCoverage({storeIds,catalogs,parts,availability,details=[],requestedQuantity}){
 const expectedIds=storeIds.map(String),expectedParts=new Set(parts.map(p=>p.key));
 const checkedCatalogs=new Set(catalogs.filter(c=>expectedIds.includes(c.storeId)&&new Set(c.parts.map(p=>p.key)).size===c.total&&c.pagesRead===c.totalPages).map(c=>c.storeId));
 const cells=new Set(availability.filter(r=>expectedIds.includes(r.storeId)&&expectedParts.has(r.key)&&r.requestedQuantity===requestedQuantity&&r.quantityVerified===true&&(r.fulfillmentSource==='retailer_cart_quantity_validation'||requestedQuantity===1&&r.fulfillmentSource==='retailer_single_unit_availability')&&typeof r.canFulfillNow==='boolean'&&Number.isFinite(r.price)&&r.price>=0).map(r=>r.storeId+':'+r.key));
 const detailKeys=new Set(details.map(d=>d.key));
 const expectedCells=expectedIds.length*expectedParts.size;
 const availabilityComplete=cells.size===expectedCells&&availability.length===expectedCells&&expectedIds.length>0;
 const catalogComplete=expectedIds.every(id=>checkedCatalogs.has(id));
 const detailsComplete=[...expectedParts].every(key=>detailKeys.has(key));
 return {storesExpected:expectedIds.length,storeIds:expectedIds,catalogStoresChecked:[...checkedCatalogs],catalogComplete,availabilityComplete,detailsComplete,
  inventoryCellsExpected:expectedCells,availabilityCellsObserved:cells.size,quantityCellsReported:0,
  dataComplete:catalogComplete&&availabilityComplete&&detailsComplete,
  errors:[...(requestedQuantity===1||availabilityComplete?[]:[{code:'OREILLY_REQUESTED_QUANTITY_UNVERIFIED'}]),...(catalogComplete?[]:[{code:'OREILLY_CATALOG_COVERAGE_UNVERIFIED'}]),...(availabilityComplete?[]:[{code:'OREILLY_AVAILABILITY_COVERAGE_INCOMPLETE'}]),...(detailsComplete?[]:[{code:'OREILLY_DETAILS_INCOMPLETE'}])]};
}
module.exports={parseCatalog,parseDetails,parseAvailability,assessCoverage,identity,stateFromHtml,isChallengeContent};
