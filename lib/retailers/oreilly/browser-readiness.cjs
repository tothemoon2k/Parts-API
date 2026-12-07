const ORIGIN='https://www.oreillyauto.com';
const REQUIRED=new Set(['/header/search','/stores/select-closest-store']);
function failure(code,diagnostics){return Object.assign(Error(code),{code,diagnostics});}
// A homepage HTTP 200 is insufficient: the site's own protected AJAX calls
// may still be denied. Let the unmodified page finish its native initialization,
// including any site-initiated reload; never replay challenges or mutate cookies.
async function prepareBrowserPage(page,{timeoutMs=30000,settleMs=500,pollMs=100}={}){
 const started=performance.now(),observations=[],passed=new Set(),requestGenerations=new WeakMap();
 let generation=0,lastNavigation=started,denied=false;
 const frame=page.mainFrame();
 const onRequest=request=>requestGenerations.set(request,generation);
 const onResponse=response=>{
  let url;try{url=new URL(response.url());}catch{return;}
  if(url.origin!==ORIGIN)return;
  const request=response.request(),status=response.status();
  if(request.resourceType()==='document'&&request.frame()===frame){
   generation++;lastNavigation=performance.now();passed.clear();
   if(status===403||status===429)denied=true;
   observations.push({path:url.pathname,status,type:'document',generation});
  }else if(REQUIRED.has(url.pathname)){
   // A late response from the previous document cannot warm this document.
   if(requestGenerations.get(request)!==generation)return;
   observations.push({path:url.pathname,status,type:request.resourceType(),generation});
   if(status===403)denied=true;
   if(status===200)passed.add(url.pathname);else passed.delete(url.pathname);
  }
 };
 const diagnostics=()=>({ms:performance.now()-started,generations:generation,observations:[...observations],nativeChallengeResponses:observations.filter(r=>r.status===429).length});
 page.on('request',onRequest);page.on('response',onResponse);
 try{
  try{await page.goto(ORIGIN+'/',{waitUntil:'domcontentloaded',timeout:timeoutMs});}
  catch(e){if(!String(e.message).includes('net::ERR_ABORTED'))throw failure('OREILLY_BROWSER_NAVIGATION_FAILED',diagnostics());}
  while(performance.now()-started<timeoutMs){
   if(denied)throw failure('OREILLY_BROWSER_ACCESS_DENIED',diagnostics());
   if(page.isClosed())throw failure('OREILLY_BROWSER_CLOSED',diagnostics());
   if(passed.has('/header/search')&&performance.now()-lastNavigation>=settleMs){
    const checkedGeneration=generation;
    const state=await page.evaluate(()=>({
     siteReady:location.origin==='https://www.oreillyauto.com'&&document.readyState==='complete'&&!!window._ost?.site?.csrfToken,
     // Returning visitors with a selected store skip automatic geolocation.
     selectedStoreReady:Number.isSafeInteger(Number(window._ost?.selectedStore?.id))&&Number(window._ost.selectedStore.id)>0
    })).catch(()=>null);
    if(state?.siteReady&&(state.selectedStoreReady||passed.has('/stores/select-closest-store'))&&!denied&&checkedGeneration===generation&&passed.has('/header/search'))return diagnostics();
   }
   await new Promise(resolve=>setTimeout(resolve,pollMs));
  }
  throw failure('OREILLY_BROWSER_NOT_READY',diagnostics());
 }finally{page.off('request',onRequest);page.off('response',onResponse);}
}
module.exports={prepareBrowserPage};
