import {pool} from '../db/pool.js';
import {localClock} from '../lib/delivery-events.js';
import {messaging as cfg} from '../config/delivery-messaging.js';
export const REMINDER_EVENT='Scheduled Delivery Reminder';
export function addDays(date:string,days:number){return new Date(Date.parse(date+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);}
export function reminderDue(schedule:{daysBefore:number;sendTime:string},deliveryDate:string,now:Date){
 const clock=localClock(now,cfg.DELIVERY_TIMEZONE),parts=schedule.sendTime.split(':').map(Number);
 const intendedDate=addDays(deliveryDate,-schedule.daysBefore),intendedSeconds=parts[0]*3600+parts[1]*60;
 const difference=(Date.parse(clock.date+'T12:00:00Z')-Date.parse(intendedDate+'T12:00:00Z'))/1000+clock.seconds-intendedSeconds;
 return difference>=0&&difference<cfg.NOTIFICATION_GRACE_MINUTES*60;
}
// Timing belongs to the template; each customer's selection creates its trigger.
const selection=`SELECT ('customer-template:'||t.id||':'||s.user_id) AS id,s.user_id::text AS "customerId",t.id AS "templateId",t.name,t.channel,
 t.reminder_days_before AS "daysBefore",to_char(t.reminder_send_time,'HH24:MI') AS "sendTime",true AS enabled
 FROM mealcart_customer_templates ct JOIN mealcart_message_templates t ON t.id=ct.template_id
 JOIN mealcart_customer_settings s ON s.user_id=ct.user_id JOIN users u ON u.id=s.user_id
 WHERE t.event='Scheduled Delivery Reminder' AND t.status='Active' AND s.notifications_enabled
 AND u.role='customer' AND lower(u.status)='active'
 AND ((t.channel='SMS' AND s.sms_enabled) OR (t.channel='Email' AND s.email_enabled))`;
export async function listReminderSchedules(){return(await pool.query(selection+' ORDER BY s.user_id,t.id')).rows;}
export async function reminderSchedule(key:string,customerId:string){return(await pool.query(selection+" AND (('customer-template:'||t.id||':'||s.user_id)=$1 OR ('template:'||t.id||':'||s.migrated_from_group_id)=$1) AND s.user_id::text=$2",[key,customerId])).rows[0]??null;}
