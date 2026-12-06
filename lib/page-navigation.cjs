// A rendered retailer page can be usable while a subframe prevents the
// DOMContentLoaded lifecycle event. Only tolerate that navigation timeout when
// the main frame reached the intended URL; the caller must still prove readiness.
async function navigateForReadiness(page,url,waitForReady){
 try{await page.goto(url,{waitUntil:'domcontentloaded'});}
 catch(error){
  if(error.name!=='TimeoutError'||page.url()!==url)throw error;
 }
 await waitForReady();
}
module.exports={navigateForReadiness};
