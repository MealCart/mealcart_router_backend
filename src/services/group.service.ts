import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db/pool.js";
import { ApiError } from "../types/api.types.js";
import type { TemplateInput } from "../validators/group.validator.js";

const templateSelect = `SELECT id,name,description,channel,event,subject,body,status,reminder_days_before AS "daysBefore",to_char(reminder_send_time,'HH24:MI') AS "sendTime",
 to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS "updatedAt" FROM mealcart_message_templates`;

async function transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
 const client = await pool.connect();
 try {
  await client.query("BEGIN");
  // Serialize customer settings and template writes.
  await client.query("SELECT pg_advisory_xact_lock(740321, 2)");
  const result = await run(client); await client.query("COMMIT"); return result;
 } catch (err) {
  await client.query("ROLLBACK");
  const pg = err as { code?: string; constraint?: string };
  if (pg.code === "23503") throw new ApiError(409,"RELATED_RECORD_CHANGED","A related record changed. Refresh and try again.");
  throw err;
 } finally { client.release(); }
}
export async function listTemplates() { return (await pool.query(templateSelect + " ORDER BY name,id")).rows; }
export async function saveTemplate(input: TemplateInput, id?: string) {
 return transaction(async client => {
  const templateId = id ?? `TPL-${randomUUID()}`;
  if (id && !(await client.query("SELECT id FROM mealcart_message_templates WHERE id=$1",[id])).rows.length) throw new ApiError(404,"TEMPLATE_NOT_FOUND","Template not found.");
  const duplicate = await client.query(`SELECT id FROM mealcart_message_templates WHERE lower(trim(name))=lower(trim($1))
   AND event=$2 AND channel=$3 AND id<>$4`,[input.name,input.event,input.channel,templateId]);
  if (duplicate.rows.length) throw new ApiError(409,"TEMPLATE_EXISTS","A template with this name already exists for this event and channel.");
  if(input.status==='Active'){
   const conflict=(await client.query(`SELECT COALESCE(g.company_name,g.email,'Customer') AS name FROM mealcart_customer_templates own JOIN users g ON g.id=own.user_id
    JOIN mealcart_customer_templates other ON other.user_id=g.id JOIN mealcart_message_templates t ON t.id=other.template_id
    WHERE own.template_id=$1 AND t.id<>$1 AND t.event=$2 AND t.status='Active'
    AND t.channel=$3
    AND ($2<>'Scheduled Delivery Reminder' OR (t.reminder_days_before=$4 AND t.reminder_send_time=$5::time)) LIMIT 1`,[templateId,input.event,input.channel,input.daysBefore??null,input.sendTime??null])).rows[0];
   if(conflict)throw new ApiError(409,'CUSTOMER_TEMPLATE_CONFLICT',`This would duplicate another active message for customer ${conflict.name}. Change that customer's selection first`);
  }
  const values = [input.name,input.description,input.channel,input.event,input.channel==='SMS'?'':input.subject,input.body,input.status,templateId,input.event==='Scheduled Delivery Reminder'?input.daysBefore:null,['Scheduled Delivery Reminder','Daily Schedule Update'].includes(input.event)?input.sendTime:null];
  if (id) await client.query("UPDATE mealcart_message_templates SET name=$1,description=$2,channel=$3,event=$4,subject=$5,body=$6,status=$7,reminder_days_before=$9,reminder_send_time=$10,updated_at=NOW() WHERE id=$8",values);
  else await client.query("INSERT INTO mealcart_message_templates (name,description,channel,event,subject,body,status,id,reminder_days_before,reminder_send_time) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",values);
  // Assignments change only through customer settings, never through template edits.
  await client.query("UPDATE mealcart_customer_settings SET version=version+1,updated_at=NOW() WHERE user_id IN (SELECT user_id FROM mealcart_customer_templates WHERE template_id=$1)",[templateId]);
  return (await client.query(templateSelect + " WHERE id=$1",[templateId])).rows[0];
 });
}
export async function deleteTemplate(id: string) {
 return transaction(async client => {
  if ((await client.query("SELECT user_id FROM mealcart_customer_templates WHERE template_id=$1 LIMIT 1",[id])).rows.length) throw new ApiError(409,"TEMPLATE_IN_USE","Remove this template from its customers before deleting it, or deactivate it.");
  if (!(await client.query("DELETE FROM mealcart_message_templates WHERE id=$1 RETURNING id",[id])).rows.length) throw new ApiError(404,"TEMPLATE_NOT_FOUND","Template not found.");
 });
}
