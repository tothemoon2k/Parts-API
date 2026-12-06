const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeComponent,validateDiscoveredCategory}=require('./components.cjs');
const response=leaf=>({searchResults:{skuRecord:{partGroupId:'test',taxonomyPath:'/parts/'+leaf}}});
test('plural component names retain intended category',()=>{assert.equal(normalizeComponent('Batteries'),'battery');assert.equal(normalizeComponent('Spark Plugs'),'spark plug');});
test('top search hit cannot silently substitute another component',()=>assert.throws(()=>validateDiscoveredCategory('battery',response('battery-chargers')),{code:'COMPONENT_AMBIGUOUS'}));
test('position qualifiers cannot be silently dropped',()=>assert.throws(()=>validateDiscoveredCategory('front brake pads',response('brake-pads')),{code:'COMPONENT_AMBIGUOUS'}));
test('exact retailer category can resolve a new component',()=>assert.equal(validateDiscoveredCategory('Brake Pads',response('brake-pads')).id,'test'));
