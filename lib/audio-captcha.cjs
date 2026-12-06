const {TwoCaptcha}=require('./twocaptcha.cjs');
const fail=code=>Object.assign(Error(code),{code});
function sixDigits(solution){
 // Live AudioTask responses used `token`; the documented field is `text`.
 const text=solution?.text??solution?.token;
 if(typeof text!=='string'||text.length>1000)throw fail('AUDIO_ANSWER_INVALID');
 if(/^[\d\s,.-]+$/.test(text)){
  const digits=text.replace(/\D/g,'');if(digits.length===6)return digits;
 }
 const words=text.toLowerCase().match(/\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g)||[];
 if(words.length!==6||/\d/.test(text))throw fail('AUDIO_ANSWER_INVALID');
 const map={zero:0,oh:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9};
 return words.map(w=>map[w]).join('');
}
class AudioCaptcha extends TwoCaptcha{
 constructor(options){super({pollMs:3000,...options});}
 get provider(){return '2captcha-audio';}
 buildTask({audioBase64}){
  if(typeof audioBase64!=='string'||!audioBase64.length||audioBase64.length>1400000||!/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64))throw fail('AUDIO_FORMAT_INVALID');
  const bytes=Buffer.from(audioBase64,'base64');
  if(bytes.length>1000000||!(bytes.subarray(0,3).toString()==='ID3'||(bytes[0]===255&&(bytes[1]&224)===224)))throw fail('AUDIO_FORMAT_INVALID');
  return {type:'AudioTask',body:audioBase64,lang:'en'};
 }
 parseSolution(result){return sixDigits(result.solution);}
}
module.exports={AudioCaptcha,sixDigits};
