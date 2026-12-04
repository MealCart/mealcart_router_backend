import {assessLocation} from '../lib/completion-location.js';
import type {PoolClient} from 'pg';
import type {ProofInput} from '../validators/delivery-proof.validator.js';
import {ApiError} from '../types/api.types.js';
/** Resolve the booking owner through the same customer membership used by messaging. */
export async function requiresTemperature(c:PoolClient,jobId:number){
 const row=(await c.query(`SELECT s.record_temperature FROM jobs j
 JOIN users u ON u.id=j.user_id AND u.role='customer'
 LEFT JOIN mealcart_customer_settings s ON s.user_id=u.id
 WHERE j.id=$1`,[jobId])).rows[0];
 return row?.record_temperature===true;
}
export function validateCompletionEvidence(input:ProofInput,photos:Buffer[],required:boolean){
 const index=input.temperaturePhotoIndex;
 if(index!==undefined&&(index!==photos.length-1||index<1))throw new ApiError(400,'TEMPERATURE_PHOTO_INVALID','Capture a separate temperature photo after your delivery photos.');
 const regular=photos.length-(index===undefined?0:1);
 if(regular<3||regular>6)throw new ApiError(400,'PHOTOS_REQUIRED','Capture 3–6 completion photos (the thermometer photo is separate).');
 if((index===undefined)!==(input.temperatureCelsius===undefined))throw new ApiError(400,'TEMPERATURE_INCOMPLETE','Provide both the temperature reading and its photo.');
 if(required&&(index===undefined||input.temperatureCelsius===undefined))throw new ApiError(400,'TEMPERATURE_REQUIRED','This customer requires a temperature reading and a thermometer photo.');
}
export function completionMetadata(input:ProofInput,links:string[],required:boolean,target:{latitude:unknown;longitude:unknown}={latitude:null,longitude:null}){
 const location=assessLocation(input.location,target,input.offline?.completedAt??new Date().toISOString());
 if(input.location&&location.status==='outside_radius'&&!location.warningAcknowledged)throw new ApiError(409,'LOCATION_WARNING_REQUIRED','You are outside the 200-metre delivery radius. Acknowledge the warning before completing.');
 return{deliveryNote:input.deliveryNote??'',deliveryLocation:location,recipientName:input.recipientName,signatureRole:'customer',scanMode:input.scanMode??'scanned',temperatureRequired:required,...(input.temperaturePhotoIndex!==undefined?{temperatureCelsius:input.temperatureCelsius,temperaturePhotoUrl:links[input.temperaturePhotoIndex]}:{})};
}
