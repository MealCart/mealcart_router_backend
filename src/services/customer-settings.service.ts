import {pool} from '../db/pool.js';
import {ApiError} from '../types/api.types.js';
import {z} from 'zod';
export const customerSettingsSchema=z.object({notificationsEnabled:z.boolean(),smsEnabled:z.boolean(),emailEnabled:z.boolean(),recordTemperature:z.boolean(),templateIds:z.array(z.string().min(1).max(40)).max(200).refine(v=>new Set(v).size===v.length,'Duplicate templates'),version:z.number().int().min(0)}).strict();
export type CustomerSettingsInput=z.infer<typeof customerSettingsSchema>;
const selection=`SELECT u.id::text AS id,COALESCE(NULLIF(trim(concat_ws(' ',u.first_name,u.last_name)),''),u.email,'Customer') AS name,
 COALESCE(u.email,'') AS email,COALESCE(u.phone,'') AS phone,COALESCE(u.company_name,'') AS company,
 COALESCE(u.address,'') AS address,u.status,COALESCE(s.notifications_enabled,false) AS "notificationsEnabled",
 COALESCE(s.sms_enabled,true) AS "smsEnabled",COALESCE(s.email_enabled,true) AS "emailEnabled",
 COALESCE(s.record_temperature,false) AS "recordTemperature",COALESCE(s.version,0) AS version,
 COALESCE((SELECT jsonb_agg(ct.template_id ORDER BY ct.template_id) FROM mealcart_customer_templates ct WHERE ct.user_id=u.id),'[]'::jsonb) AS "templateIds"
 FROM users u LEFT JOIN mealcart_customer_settings s ON s.user_id=u.id WHERE u.role='customer'`;
export async function listCustomerSettings(){try{return(await pool.query(selection+' ORDER BY lower(COALESCE(u.first_name,\'\')),u.id')).rows;}catch(error){throw migrationError(error);}}
export async function saveCustomerSettings(id:string,input:CustomerSettingsInput){
 if(!/^[1-9]\d*$/.test(id)||Number(id)>2147483647)throw new ApiError(400,'BAD_CUSTOMER','Invalid customer ID');
 const c=await pool.connect();try{
 await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(740321,2)');
 const user=(await c.query("SELECT id FROM users WHERE id=$1 AND role='customer' FOR UPDATE",[id])).rows[0];
 if(!user)throw new ApiError(404,'CUSTOMER_NOT_FOUND','Customer not found. Create customers in the customer portal.');
 const old=(await c.query('SELECT version FROM mealcart_customer_settings WHERE user_id=$1 FOR UPDATE',[id])).rows[0];
 if((old?.version??0)!==input.version)throw new ApiError(409,'CUSTOMER_SETTINGS_CHANGED','Customer settings changed. Refresh and reopen the editor before saving.');
 const templates=(await c.query("SELECT id,event,channel,status,reminder_days_before,to_char(reminder_send_time,'HH24:MI') AS reminder_send_time FROM mealcart_message_templates WHERE id=ANY($1::varchar[]) FOR SHARE",[input.templateIds])).rows;
 if(templates.length!==input.templateIds.length)throw new ApiError(400,'INVALID_TEMPLATES','A selected template no longer exists. Refresh and try again.');
 validateSelections(templates);
 await c.query(`INSERT INTO mealcart_customer_settings(user_id,notifications_enabled,sms_enabled,email_enabled,record_temperature)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id) DO UPDATE SET notifications_enabled=EXCLUDED.notifications_enabled,
 sms_enabled=EXCLUDED.sms_enabled,email_enabled=EXCLUDED.email_enabled,record_temperature=EXCLUDED.record_temperature,
 version=mealcart_customer_settings.version+1,updated_at=now()`,[id,input.notificationsEnabled,input.smsEnabled,input.emailEnabled,input.recordTemperature]);
 await c.query('DELETE FROM mealcart_customer_templates WHERE user_id=$1',[id]);
 await c.query('INSERT INTO mealcart_customer_templates(user_id,template_id) SELECT $1,unnest($2::varchar[])',[id,input.templateIds]);
 const row=(await c.query(selection+' AND u.id=$1',[id])).rows[0];await c.query('COMMIT');return row;
 }catch(e){await c.query('ROLLBACK');throw migrationError(e);}finally{c.release();}
}
export function validateSelections(templates:any[]){
 const active=templates.filter(t=>t.status==='Active');
 const keys=active.map(t=>t.channel+':'+t.event+(t.event==='Scheduled Delivery Reminder'?':'+t.reminder_days_before+':'+t.reminder_send_time:''));
 if(new Set(keys).size!==keys.length)throw new ApiError(400,'DUPLICATE_CUSTOMER_TEMPLATE','Choose one active template per channel and event; reminder times must also be different within each channel.');
}

function migrationError(error:unknown){
 const code=(error as {code?:string}).code;
 if(code==='42P01'||code==='42703')return new ApiError(503,'CUSTOMER_SETTINGS_MIGRATION_REQUIRED','Run 20261204_direct_customer_settings.sql on the shared database before using customer settings.');
 return error;
}
