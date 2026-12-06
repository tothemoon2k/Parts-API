const test=require('node:test'),assert=require('node:assert/strict');
const {AudioCaptcha,sixDigits}=require('./audio-captcha.cjs');
test('audio accepts six digits or six number words including the observed token field',()=>{
 assert.equal(sixDigits({text:'1, 2, 3, 4, 5, 6'}),'123456');
 assert.equal(sixDigits({token:'The numbers are zero, one, two, three, four, five.'}),'012345');
});
test('ambiguous, short, mixed and opaque token answers cannot become a code',()=>{
 for(const text of ['one two three','one two three four five six seven','one two three four five 6','not a number','abc123456','1234567'])assert.throws(()=>sixDigits({token:text}),{code:'AUDIO_ANSWER_INVALID'});
});
test('WAV and oversized audio fail before task reservation',async()=>{
 let spent=0;const solver=new AudioCaptcha({apiKey:'key',budget:{reserve:()=>spent++}});
 for(const body of [Buffer.from('RIFF-not-an-mp3'),Buffer.alloc(1000001)])await assert.rejects(solver.solve({audioBase64:body.toString('base64')}),{code:'AUDIO_FORMAT_INVALID'});
 assert.equal(spent,0);
});
test('audio task returns only the parsed code without proxy credentials or transcript logs',async()=>{
 let clock=0;const calls=[],logs=[],responses=[{errorId:0,taskId:123},{errorId:0,status:'ready',solution:{token:'one two three four five six'}}];
 const solver=new AudioCaptcha({apiKey:'private-key',proxyUrl:'http://private:secret@proxy.example:7000',budget:{reserve:()=>1},now:()=>clock,sleep:async ms=>{clock+=ms;},log:x=>logs.push(x),fetchImpl:async(url,options)=>{calls.push(JSON.parse(options.body));return {ok:true,json:async()=>responses.shift()};}});
 assert.equal(await solver.solve({audioBase64:Buffer.from('ID3-mp3-test').toString('base64')}),'123456');
 assert.equal(calls[0].task.type,'AudioTask');assert.equal(JSON.stringify(calls).includes('proxy.example'),false);assert.equal(logs.some(x=>x.includes('one two')||x.includes('123456')||x.includes('private-key')),false);
});
