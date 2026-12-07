// Translate repair language into a retailer category plus explicit requirements.
// Common terminology is deterministic, so it adds no model/network latency.
const {categories}=require('./component-catalog.json');
const plurals={gaskets:'gasket',pads:'pad',rotors:'rotor',plugs:'plug',filters:'filter',batteries:'battery',belts:'belt',sensors:'sensor',struts:'strut',shocks:'shock',blades:'blade',handles:'handle',pumps:'pump',thermostats:'thermostat',caps:'cap',joints:'joint',coils:'coil'};
const normalize=value=>String(value||'').toLowerCase().replace(/[-_&]/g,' ').replace(/\b[a-z]+\b/g,w=>plurals[w]||w).replace(/\s+/g,' ').trim();
const aliases={
 'brake pad':'brake pads','brake rotor':'brake rotor','brake disc':'brake rotor',
 'air filter':'air filter','engine air filter':'air filter','cabin air filter':'cabin air filter','cabin filter':'cabin air filter',
 'battery':'battery','car battery':'battery','automotive battery':'battery',
 'spark plug':'spark plug','starter':'starter','starter motor':'starter','radiator':'radiator',
 'belt':'belt','serpentine belt':'belt','drive belt':'belt',
 'oxygen sensor':'oxygen sensor','o2 sensor':'oxygen sensor','air fuel ratio sensor':'oxygen sensor',
 'strut assembly':'strut assembly','loaded strut':'strut assembly','complete strut':'strut assembly','quick strut':'strut assembly',
 'windshield wiper blade':'windshield wiper blade','wiper blade':'windshield wiper blade','wiper':'windshield wiper blade',
 'exterior door handle':'exterior door handle','outside door handle':'exterior door handle',
 'antifreeze':'antifreeze','coolant':'antifreeze','engine coolant':'antifreeze',
 'water pump':'water pump','thermostat':'thermostat','thermostat housing':'thermostat',
 'power steering pump':'power steering pump','motor oil':'engine oil','engine oil':'engine oil','oil filter':'oil filter',
 'fuel pump':'fuel pump','gas cap':'gas cap','fuel cap':'gas cap','fuel tank cap':'gas cap',
 'alternator':'alternator','ball joint':'ball joint'
};
function parseComponentIntent(text){
 if(typeof text!=='string'||!text.trim()||text.length>100)throw Error('A component name is required');
 const pieces=text.toLowerCase().split(/\s+(?:and|plus)\s+|\s*\+\s*/);
 if(pieces.length>4)throw Object.assign(Error('At most four components per lookup'),{code:'COMPONENT_AMBIGUOUS'});
 return pieces.map((original,index)=>{
  const constraints={},quantities=[];let value=original;
  value=value.replace(/\b(?:set|pack)\s+of\s+(\d+)\b/g,(_,n)=>{quantities.push({value:Number(n),unit:'piece'});return ' ';});
  value=value.replace(/\bpair\b/g,()=>{quantities.push({value:2,unit:'piece'});return ' ';});
  value=value.replace(/\b(\d+(?:\.\d+)?)\s*(quarts?|qts?|gallons?|gals?|liters?|litres?)\b/g,(_,n,u)=>{quantities.push({value:Number(n),unit:/^q/.test(u)?'quart':/^g/.test(u)?'gallon':'liter'});return ' ';});
  value=value.replace(/\b(\d+(?:\.\d+)?)\s*(?:v|volt|volts)\b/g,(_,n)=>{constraints.voltage=Number(n);return ' ';});
  for(const [axis,terms] of Object.entries({axle:['front','rear'],flow:['upstream','downstream'],side:['left','right']})){
   const found=terms.filter(t=>new RegExp('\\b'+t+'\\b').test(value));
   if(found.length>1)throw Object.assign(Error('Specify one '+axis+' position per component'),{code:'COMPONENT_AMBIGUOUS'});
   if(found.length){constraints[axis]=found[0];value=value.replace(new RegExp('\\b'+found[0]+'\\b','g'),' ');}
  }
  value=normalize(value.replace(/\b(?:replacement|replace|replacing)\b/g,' ').replace(/[(),]/g,' '));
  if(!value)throw Object.assign(Error('No component remains after extracting requirements'),{code:'COMPONENT_AMBIGUOUS'});
  const key=aliases[value]||value,category=categories[key];
  if(value==='serpentine belt')constraints.form='serpentine belt';
  if(['strut assembly','loaded strut','complete strut','quick strut'].includes(value))constraints.form='strut assembly';
  if(value==='thermostat')constraints.form='thermostat';
  return {id:'component-'+(index+1),original:original.trim(),normalized:value,searchTerm:key,category:category?{...category,mappingSource:'verified retailer category and repair-language aliases'}:null,constraints,requestedAmounts:quantities};
 });
}
function assessRequirements(intent,item,detail){
 const unresolved=[],mismatches=[];
 const notes=[item.location,detail?.location,item.itemLocation,detail?.itemLocation].filter(Boolean).join(' ').toLowerCase();
 for(const [axis,terms] of Object.entries({axle:['front','rear'],flow:['upstream','downstream'],side:['left','right']})){
  const expected=intent.constraints[axis];if(!expected)continue;
  const found=terms.filter(t=>new RegExp('\\b'+t+'\\b').test(notes));
  if(found.includes(expected))continue;
  if(found.length)mismatches.push(axis);else unresolved.push(axis);
 }
 const attributes=value=>Array.isArray(value)?Object.fromEntries(value.filter(x=>typeof x?.name==='string').map(x=>[x.name,x.value])):value||{};
 const attrs={...attributes(item.productAttributes),...attributes(detail?.productAttributes)};
 if(intent.constraints.voltage){
  const raw=Object.entries(attrs).find(([k])=>/^voltage(?: output)?$/i.test(k))?.[1];
  const voltage=raw==null?null:Number.parseFloat(String(raw));
  if(!Number.isFinite(voltage))unresolved.push('voltage');else if(voltage!==intent.constraints.voltage)mismatches.push('voltage');
 }
 const name=String(item.itemDescription||detail?.itemDescription||'').toLowerCase();
 const form=intent.constraints.form;
 if(form==='serpentine belt'&&!/serpentine|micro[- ]?v/.test(name)){
  if(/\bv[- ]belt\b|timing belt/.test(name))mismatches.push('form');else unresolved.push('form');
 }
 if(form==='strut assembly'){
  const spring=String(attrs['Coil Spring Included']??'').toLowerCase();
  if(spring==='no'||spring==='false')mismatches.push('form');
  else if(!/strut.*assembl|loaded.*strut|complete.*strut|quick[- ]strut|strut.*coil.*spring/.test(name)&&!(spring==='yes'&&/strut/.test(name))){
   if(/shock absorber|bare strut|strut mount|strut boot/.test(name))mismatches.push('form');else unresolved.push('form');
  }
 }
 if(form==='thermostat'){
  const included=String(attrs['Thermostat Included']??'').toLowerCase();
  const evidence=[name,...Object.values(item.displayNotesTypes||{}).flat(),...Object.values(detail?.displayNotesTypes||{}).flat()].join(' ').toLowerCase();
  if(included==='no'||included==='false'||/without thermostat|thermostat not included/.test(evidence))mismatches.push('form');
  else if(included!=='yes'&&!/includes thermostat|thermostat assembly|thermostat\/water outlet/.test(evidence)&&/housing|water outlet/.test(name))unresolved.push('form');
 }
 return {componentId:intent.id,status:mismatches.length?'excluded':unresolved.length?'conditional':'matches',constraints:intent.constraints,unresolved,mismatches,requestedAmounts:intent.requestedAmounts};
}
module.exports={parseComponentIntent,assessRequirements,normalizeComponent:normalize};
