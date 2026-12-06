function normalizeLookupInput(input){
 if(!input||typeof input!=='object'||typeof input.component!=='string')throw Error('A component name is required');
 const component=input.component.trim().toLowerCase();
 if(!component||component.length>100)throw Error('Invalid component name');
 if(input.vin!==undefined){
  if(typeof input.vin!=='string'||input.plate!==undefined||input.state!==undefined)throw Error('Supply VIN or plate and state, not both');
  const vin=input.vin.trim().toUpperCase();
  if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin))throw Error('VIN must contain 17 valid characters');
  return {vin,component};
 }
 if(typeof input.plate!=='string'||typeof input.state!=='string')throw Error('Plate and state are required');
 const plate=input.plate.replace(/[-\s]/g,'').toUpperCase(),state=input.state.trim().toUpperCase();
 if(!/^[A-Z0-9]{1,10}$/.test(plate)||!/^[A-Z]{2}$/.test(state))throw Error('Invalid plate or state');
 return {plate,state,component};
}
module.exports={normalizeLookupInput};
