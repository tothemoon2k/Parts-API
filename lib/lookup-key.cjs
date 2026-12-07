const {parseComponentIntent}=require('./component-intent.cjs');
// Share only semantically identical AutoZone requests. Preserve vehicle,
// component order, fitment constraints and requested amounts in the key.
function lookupKey(input){
 if(input.retailer==='oreilly')return JSON.stringify(input);
 try{return JSON.stringify({...input,component:parseComponentIntent(input.component).map(({searchTerm,constraints,requestedAmounts})=>({searchTerm,constraints,requestedAmounts}))});}
 catch{return JSON.stringify(input);}// Let the normal resolver report ambiguous input.
}
module.exports={lookupKey};
