import {createHash} from 'node:crypto';
import nodemailer from 'nodemailer';
import {messaging as cfg} from '../config/delivery-messaging.js';
export class ProviderFailure extends Error {constructor(public disposition:'blocked'|'failed'|'unknown',message:string){super(message);}}
type NotificationMessage={id:string;channel:string;recipient:string;body:string;subject:string};
const smsEndpoint='https://api.mobilemessage.com.au/v1/messages';

function australianMobile(value:unknown):string|null{
 if(typeof value!=='string')return null;
 const number=value.trim().replace(/[\s()-]/g,'');
 if(/^04\d{8}$/.test(number))return '61'+number.slice(1);
 if(/^\+?614\d{8}$/.test(number))return number.replace(/^\+/,'');
 return null;
}

async function sendSms(message:NotificationMessage):Promise<string>{
 if(!cfg.MOBILE_MESSAGE_API_USERNAME||!cfg.MOBILE_MESSAGE_API_PASSWORD||!cfg.MOBILE_MESSAGE_SENDER){
  throw new ProviderFailure('blocked','Mobile Message credentials or sender are missing. Set MOBILE_MESSAGE_API_USERNAME, MOBILE_MESSAGE_API_PASSWORD and MOBILE_MESSAGE_SENDER on the notification worker.');
 }
 const to=australianMobile(message.recipient);
 if(!to)throw new ProviderFailure('failed','Mobile Message requires an Australian mobile number (04xxxxxxxx or +614xxxxxxxx).');
 if(!message.id||!message.body.trim())throw new ProviderFailure('failed','SMS receipt reference and message body are required.');

 const body=JSON.stringify({
  enable_unicode:true,
  shorten_urls:false,
  messages:[{to,message:message.body,sender:cfg.MOBILE_MESSAGE_SENDER,custom_ref:message.id}],
 });
 // An exact replay uses the same key. A corrected, definitively rejected
 // notification may have a new payload; uncertain sends stay out of the retry queue.
 const idempotencyKey='mealcart-sms-'+createHash('sha256').update(message.id+'\n'+body).digest('hex');
 let response:Response;
 try{
  response=await fetch(smsEndpoint,{
   method:'POST',
   headers:{
    Authorization:'Basic '+Buffer.from(cfg.MOBILE_MESSAGE_API_USERNAME+':'+cfg.MOBILE_MESSAGE_API_PASSWORD).toString('base64'),
    'Content-Type':'application/json',
    Accept:'application/json',
    'Idempotency-Key':idempotencyKey,
   },
   body,
   redirect:'error',
   signal:AbortSignal.timeout(20000),
  });
 }catch{
  throw new ProviderFailure('unknown','Mobile Message submission was interrupted. Check its API logs using the receipt reference before any resend.');
 }

 if(!response.ok){
  await response.body?.cancel().catch(()=>{});
  if(response.status===401)throw new ProviderFailure('blocked','Mobile Message authentication failed (HTTP 401). Check the API username and password on the notification worker.');
  if(response.status===403)throw new ProviderFailure('blocked','Mobile Message refused the send (HTTP 403). Check available SMS credits and account permissions.');
  if(response.status===429)throw new ProviderFailure('blocked','Mobile Message is busy (HTTP 429). This notification can retry on a later worker pass.');
  if(response.status>=500||[408,409,422].includes(response.status)){
   throw new ProviderFailure('unknown',`Mobile Message could not confirm this submission (HTTP ${response.status}). Check its API logs before any resend.`);
  }
  throw new ProviderFailure('failed',`Mobile Message rejected the SMS request (HTTP ${response.status}). Check the sender, recipient and message in its API logs.`);
 }

 const data:unknown=await response.json().catch(()=>null);
 const batch=data as {status?:unknown;results?:unknown[]}|null;
 if(!batch||batch.status!=='complete'||!Array.isArray(batch.results)||batch.results.length!==1){
  throw new ProviderFailure('unknown','Mobile Message returned an unconfirmed SMS result. Check its API logs before any resend.');
 }
 const result=batch.results[0] as {status?:unknown;to?:unknown;message_id?:unknown}|null;
 if(result?.status==='blocked'){
  // Recipient suppression is terminal here: our "blocked" queue state retries
  // configuration failures automatically, which must not repeatedly target opt-outs.
  throw new ProviderFailure('failed','Mobile Message blocked this recipient, for example because they unsubscribed. The SMS was not accepted.');
 }
 if(result?.status==='error')throw new ProviderFailure('failed','Mobile Message rejected this recipient or message. Check its API logs for the receipt reference.');
 if(result?.status!=='success'||typeof result.message_id!=='string'||!result.message_id.trim()||australianMobile(result.to)!==to){
  throw new ProviderFailure('unknown','Mobile Message did not confirm the expected recipient and message identifier. Check its API logs before any resend.');
 }
 return result.message_id;
}

export async function sendNotification(message:NotificationMessage){
 if(message.channel==='SMS')return sendSms(message);
 if(!cfg.SMTP_USER||!cfg.SMTP_PASSWORD)throw new ProviderFailure('blocked','SMTP environment variables are missing');
 const transport=nodemailer.createTransport({host:cfg.SMTP_HOST,port:cfg.SMTP_PORT,secure:cfg.SMTP_PORT===465,requireTLS:true,auth:{user:cfg.SMTP_USER,pass:cfg.SMTP_PASSWORD},connectionTimeout:15000,greetingTimeout:15000,socketTimeout:20000,logger:false,debug:false});
 try{const result=await transport.sendMail({from:{name:cfg.EMAIL_FROM_NAME,address:cfg.EMAIL_FROM},to:message.recipient,subject:message.subject.replace(/[\r\n]/g,' '),text:message.body,messageId:`<mealcart-${message.id}@${cfg.EMAIL_FROM.split('@')[1]||'mealcart.com.au'}>`});if(!result.accepted?.length)throw new ProviderFailure('failed','SMTP server rejected recipient');return String(result.messageId);}catch(error){if(error instanceof ProviderFailure)throw error;const e=error as {code?:string;responseCode?:number};throw new ProviderFailure(e.responseCode&&e.responseCode>=500?'failed':e.code==='EAUTH'?'blocked':'unknown',`SMTP ${e.code??'send interrupted'}${e.responseCode?' ('+e.responseCode+')':''}; uncertain sends are never retried automatically`);}finally{transport.close();}
}
