const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');

const fixture={
 id:'63121092-f872-4c68-b02f-a573650cebd2',channel:'SMS',recipient:'+61491570156',
 body:'Your delivery is confirmed for 10am.',subject:'Delivery update',
};
const messageId='36be1431-70d8-485c-a4ef-0a4290c57409';
function response(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});}
function success(to='61491570156'){return response({status:'complete',results:[{status:'success',to,message_id:messageId,cost:1}]});}
function harness({config={},send=async()=>success(),mail=async()=>({accepted:['customer@example.com'],messageId:'smtp-id'})}={}){
 const calls=[],mailCalls=[],transports=[],closed=[];
 const settings={MOBILE_MESSAGE_API_USERNAME:'test-api-user',MOBILE_MESSAGE_API_PASSWORD:'test-api-password',MOBILE_MESSAGE_SENDER:'61491570006',SMTP_USER:'sender@example.com',SMTP_PASSWORD:'smtp-password',SMTP_HOST:'smtp.example.com',SMTP_PORT:465,EMAIL_FROM:'sender@example.com',EMAIL_FROM_NAME:'Mealcart',...config};
 const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/services/notification-provider.service.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,Buffer,AbortSignal,JSON,
  fetch:async(url,options)=>{calls.push({url,options});return send(url,options);},
  require:id=>{
   if(id==='node:crypto')return require('node:crypto');
   if(id==='../config/delivery-messaging.js')return{messaging:settings};
   if(id==='nodemailer')return{createTransport:options=>{transports.push(options);return{sendMail:async message=>{mailCalls.push(message);return mail(message);},close:()=>closed.push(true)};}};
   throw Error('Unexpected import '+id);
  },
 });
 return{service:module.exports,calls,settings,mailCalls,transports,closed,send:changes=>module.exports.sendNotification({...fixture,...changes})};
}
function failure(h,disposition){return error=>error instanceof h.service.ProviderFailure&&error.disposition===disposition;}

test('SMS uses Mobile Message Basic-auth JSON and returns the per-message identifier',async()=>{
 const h=harness();assert.equal(await h.send(),messageId);assert.equal(h.calls.length,1);
 const {url,options}=h.calls[0];assert.equal(url,'https://api.mobilemessage.com.au/v1/messages');assert.equal(options.method,'POST');assert.equal(options.redirect,'error');
 assert.equal(options.headers.Authorization,'Basic '+Buffer.from('test-api-user:test-api-password').toString('base64'));assert.equal(options.headers['Content-Type'],'application/json');
 const body=JSON.parse(options.body);assert.deepEqual(body.messages,[{to:'61491570156',message:fixture.body,sender:'61491570006',custom_ref:fixture.id}]);
 assert.equal(body.enable_unicode,true);assert.equal(body.shorten_urls,false);assert.equal(h.mailCalls.length,0);
});
test('Unicode names and message text are preserved for the provider',async()=>{
 const h=harness(),body='Hello José — delivery at 10am ✅';await h.send({body});assert.equal(JSON.parse(h.calls[0].options.body).messages[0].message,body);
});
for(const recipient of ['0491570156','61491570156','+61491570156','04 9157 0156','(+61) 491-570-156'])test('normalizes Australian mobile '+recipient,async()=>{
 const h=harness();await h.send({recipient});assert.equal(JSON.parse(h.calls[0].options.body).messages[0].to,'61491570156');
});
for(const recipient of ['+94771234567','+61355501234','1800160401','not-a-phone',''])test('rejects unsupported SMS recipient locally: '+recipient,async()=>{
 const h=harness();await assert.rejects(h.send({recipient}),failure(h,'failed'));assert.equal(h.calls.length,0);
});
for(const key of ['MOBILE_MESSAGE_API_USERNAME','MOBILE_MESSAGE_API_PASSWORD','MOBILE_MESSAGE_SENDER'])test('missing '+key+' blocks without sending',async()=>{
 const h=harness({config:{[key]:''}});await assert.rejects(h.send(),failure(h,'blocked'));assert.equal(h.calls.length,0);
});
test('empty receipt identity or message body never reaches the provider',async()=>{
 const h=harness();await assert.rejects(h.send({id:''}),failure(h,'failed'));await assert.rejects(h.send({body:'  '}),failure(h,'failed'));assert.equal(h.calls.length,0);
});
test('an exact replay retains its idempotency key; another receipt or corrected payload uses a different key',async()=>{
 const h=harness();await h.send();await h.send();await h.send({id:'another-receipt'});await h.send({body:'Corrected message'});
 const keys=h.calls.map(c=>c.options.headers['Idempotency-Key']);assert.equal(keys[0],keys[1]);assert.notEqual(keys[0],keys[2]);assert.notEqual(keys[0],keys[3]);assert(keys.every(key=>key.length<=255));
});
for(const status of [401,403,429])test('HTTP '+status+' is blocked for a later configuration/credit/concurrency retry',async()=>{
 const h=harness({send:async()=>response({error:'provider error'},status)});await assert.rejects(h.send(),failure(h,'blocked'));assert.equal(h.calls.length,1);
});
for(const status of [400,404,405])test('HTTP '+status+' is a definitive request failure',async()=>{
 const h=harness({send:async()=>response({error:'rejected'},status)});await assert.rejects(h.send(),failure(h,'failed'));assert.equal(h.calls.length,1);
});
for(const status of [408,409,422,500,502,503])test('HTTP '+status+' retains uncertainty and performs no automatic resend',async()=>{
 const h=harness({send:async()=>response({error:'uncertain'},status)});await assert.rejects(h.send(),failure(h,'unknown'));assert.equal(h.calls.length,1);
});
test('network interruption is uncertain and never leaks credentials or blindly resends',async()=>{
 const h=harness({send:async()=>{throw Error('interrupted: test-api-password');}});
 await assert.rejects(h.send(),error=>failure(h,'unknown')(error)&&!error.message.includes('test-api-password'));assert.equal(h.calls.length,1);
});
for(const resultStatus of ['error','blocked'])test('HTTP 200 with recipient '+resultStatus+' cannot be recorded as accepted',async()=>{
 const h=harness({send:async()=>response({status:'complete',results:[{status:resultStatus,error:'rejected',item:0}]})});await assert.rejects(h.send(),failure(h,'failed'));
});
for(const data of [null,{}, {status:'complete',results:[]},{status:'complete',results:[{status:'success',to:'61491570156'}]}, {status:'complete',results:[{status:'success',to:'61491570737',message_id:messageId}]},{status:'complete',results:[{status:'success',to:'61491570156',message_id:messageId},{status:'success',to:'61491570156',message_id:'other'}]}])test('malformed or mismatched acceptance remains unknown: '+JSON.stringify(data),async()=>{
 const h=harness({send:async()=>response(data)});await assert.rejects(h.send(),failure(h,'unknown'));
});
test('a non-JSON successful HTTP response cannot masquerade as an accepted SMS',async()=>{
 const h=harness({send:async()=>new Response('<html>Unavailable</html>',{status:200})});await assert.rejects(h.send(),failure(h,'unknown'));
});
test('SMTP email still sends without any SMS provider credentials and closes its transport',async()=>{
 const h=harness({config:{MOBILE_MESSAGE_API_USERNAME:'',MOBILE_MESSAGE_API_PASSWORD:'',MOBILE_MESSAGE_SENDER:''}});
 assert.equal(await h.send({channel:'Email',recipient:'customer@example.com',subject:'Subject\r\nHeader'}),'smtp-id');assert.equal(h.calls.length,0);assert.equal(h.mailCalls[0].to,'customer@example.com');assert.equal(h.mailCalls[0].subject,'Subject  Header');assert.equal(h.closed.length,1);
});
test('SMTP authentication failure retains its existing blocked result',async()=>{
 const h=harness({mail:async()=>{throw Object.assign(Error('auth'),{code:'EAUTH'});}});await assert.rejects(h.send({channel:'Email',recipient:'customer@example.com'}),failure(h,'blocked'));assert.equal(h.calls.length,0);assert.equal(h.closed.length,1);
});
