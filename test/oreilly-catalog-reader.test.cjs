const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createCatalogReader}=require('../lib/retailers/oreilly/catalog-reader.cjs');
const ORIGIN='https://www.oreillyauto.com',stores=[{id:'1',latitude:35,longitude:-80},{id:'2',latitude:36,longitude:-81}];
function fixture(){
 const client=new EventEmitter(),waiting=new Map(),requests=[],continued=[];let count=0;
 client.cookies=[{name:'selectedStoreId',value:'1'},{name:'lat',value:'35'},{name:'lng',value:'-80'},{name:'_abck',value:'older-native-value'}];
 client.send=async(method,arg)=>{
  if(method==='Network.getCookies')return {cookies:client.cookies};
  if(method==='Fetch.enable'){client.patterns=arg.patterns;return {};}
  if(method==='Fetch.disable'){client.disabled=true;return {};}
  if(method==='Fetch.continueRequest'){continued.push(arg);const entry=waiting.get(arg.requestId);waiting.delete(arg.requestId);entry.resolve({url:client.redirect||entry.url,status:200,text:'catalog body'});return {};}
  if(method==='Fetch.failRequest'){const entry=waiting.get(arg.requestId);waiting.delete(arg.requestId);entry.reject(Error('aborted'));return {};}
  throw Error('Unexpected protocol method');
 };
 client.detach=async()=>{client.detached=true;};
 const transport={request:url=>{requests.push(url);return new Promise((resolve,reject)=>{const requestId=String(++count);waiting.set(requestId,{resolve,reject,url});client.emit('Fetch.requestPaused',{requestId,request:{url,method:'GET',headers:{Cookie:'JSESSIONID=native; _abck=current-native-value; selectedStoreId=1; lat=35; lng=-80',Accept:'text/html'}}});});}};
 return {client,transport,requests,continued,page:{createCDPSession:async()=>client},stores,catalogUrl:ORIGIN+'/search?q=brake%20pads'};
}
test('catalog reader scopes location per GET, preserves native cookies and returns a clean pagination URL',async()=>{
 const f=fixture(),reader=await createCatalogReader(f),r=await reader.request('2',ORIGIN+'/search?q=brake%20pads&page=2');
 const url=new URL(r.url);assert.equal(url.searchParams.get('page'),'2');assert.equal(url.searchParams.get('q'),'brake pads');assert.equal(url.searchParams.has('_airstrikeCatalogRead'),false);
 const cookie=f.continued[0].headers.find(h=>h.name==='Cookie').value;assert.match(cookie,/JSESSIONID=native/);assert.match(cookie,/_abck=current-native-value/);assert.doesNotMatch(cookie,/older-native-value/);assert.match(cookie,/selectedStoreId=2/);assert.match(cookie,/lat=36/);assert.match(cookie,/lng=-81/);
 assert.equal(f.client.cookies[0].value,'1');await reader.close();assert.equal(f.client.disabled,true);assert.equal(f.client.detached,true);assert.equal(f.client.listenerCount('Fetch.requestPaused'),0);
});
test('catalog reader rejects unrelated routes, components, origins and invalid pagination before dispatch',async()=>{
 const f=fixture(),reader=await createCatalogReader(f);
 for(const path of ['/cart/delete','/search?q=alternator','https://example.com/search?q=brake%20pads','/search?q=brake%20pads&page=0','/search?q=brake%20pads&page=101','/search?q=brake%20pads&page=2&page=3','/search?q=brake%20pads&_airstrikeCatalogRead=foreign'])await assert.rejects(reader.request('2',path),/CATALOG_READ_INVALID/);
 await assert.rejects(reader.request('999',f.catalogUrl),/CATALOG_READ_INVALID/);assert.equal(f.requests.length,0);await reader.close();
});
test('catalog reader rejects redirects that could lose the per-request store',async()=>{
 const f=fixture(),reader=await createCatalogReader(f);f.client.redirect=f.catalogUrl;await assert.rejects(reader.request('2',f.catalogUrl),/CATALOG_REDIRECT_UNVERIFIED/);await reader.close();assert.equal(f.client.detached,true);
});
test('a changed browser location fails isolation and still removes interception',async()=>{
 const f=fixture(),reader=await createCatalogReader(f);f.client.cookies[0].value='2';await assert.rejects(reader.close(),/CATALOG_LOCATION_CHANGED/);assert.equal(f.client.disabled,true);assert.equal(f.client.detached,true);await assert.rejects(reader.request('2',f.catalogUrl),/CATALOG_READER_CLOSED/);
});
