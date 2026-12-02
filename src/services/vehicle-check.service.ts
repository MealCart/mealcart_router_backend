import {pool} from '../db/pool.js';
import type {PoolClient} from 'pg';
import {ApiError} from '../types/api.types.js';
import {localClock} from '../lib/delivery-events.js';
import {messaging} from '../config/delivery-messaging.js';
import {checkAnswers,vehicleItems,type CheckPhase} from '../lib/vehicle-checks.js';
import {saveEvidence,removeMedia,type StoredMedia} from './proof-storage.service.js';
import type {VehicleCheckInput} from '../validators/vehicle-check.validator.js';

async function dayRoutes(c:Pick<PoolClient,'query'>,driver:string,date:string,lock=false){return(await c.query(`SELECT p.*,p.plan_date::text AS date,to_char(p.created_at::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS snapshot FROM route_plans p WHERE p.driver_id=$1 AND p.plan_date=$2 AND p.status='Planned' ORDER BY p.public_id${lock?' FOR UPDATE':''}`,[driver,date])).rows;}
async function linkRoutes(c:PoolClient,checkIds:string[],routes:any[]){for(const id of checkIds)for(const p of routes)await c.query(`INSERT INTO mealcart_vehicle_check_routes(check_id,plan_id,plan_created_at,route_snapshot) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING`,[id,p.public_id,p.snapshot,JSON.stringify({id:p.public_id,createdAt:p.snapshot,date:p.date,driverId:p.driver_id,stops:p.stop_arrivals})]);}
export async function requireVehicleStart(c:PoolClient,driver:string,date:string){
 const checks=(await c.query('SELECT id,phase FROM mealcart_vehicle_checks WHERE driver_id=$1 AND check_date=$2',[driver,date])).rows;
 if(checks.some(r=>r.phase==='end'))throw new ApiError(409,'DAY_CLOSED','The end-of-day vehicle check is already submitted. Contact the office before starting more work.');
 const start=checks.find(r=>r.phase==='start');if(!start)throw new ApiError(409,'VEHICLE_CHECK_REQUIRED','Complete the required start-of-day vehicle check before starting a route.');
 await linkRoutes(c,[start.id],await dayRoutes(c,driver,date));
}
const pending=(p:any)=>p.stop_arrivals.some((s:any)=>s.stopId!=='__DEPOT__'&&s.status==='Pending');
export async function vehicleDay(driver:string,date:string){
 const routes=await dayRoutes(pool,driver,date);
 const checks=(await pool.query(`SELECT c.*,c.check_date::text AS check_date,EXISTS(SELECT 1 FROM mealcart_vehicle_checks e WHERE e.driver_id=c.driver_id AND e.check_date=c.check_date AND e.phase='end') AS end_received,COALESCE((SELECT jsonb_agg(r.route_snapshot ORDER BY r.plan_id) FROM mealcart_vehicle_check_routes r WHERE r.check_id=c.id),'[]'::jsonb) AS routes FROM mealcart_vehicle_checks c WHERE driver_id=$1 AND check_date=$2 ORDER BY received_at`,[driver,date])).rows;
 return{driverId:driver,date,timeZone:messaging.DELIVERY_TIMEZONE,items:{start:vehicleItems('start'),end:vehicleItems('end')},checks,routes:routes.map(p=>({id:p.public_id,planCreatedAt:p.snapshot,pending:pending(p),stopCount:p.stop_arrivals.filter((s:any)=>s.stopId!=='__DEPOT__').length})),endReady:routes.length>0&&!routes.some(pending)};
}
export async function submitVehicleCheck(driver:string,input:VehicleCheckInput,photos:Buffer[]){
 if(driver!==input.expectedDriverId)throw new ApiError(409,'DRIVER_CHANGED','This saved report belongs to a different driver account.');
 try{checkAnswers(input.phase,input.answers,photos.length);}catch(e){throw new ApiError(400,'CHECK_INCOMPLETE',(e as Error).message);}
 const at=Date.parse(input.recordedAt);
 if(at>Date.now()+300000||at<Date.now()-7*86400000||localClock(new Date(at),messaging.DELIVERY_TIMEZONE).date!==input.date)throw new ApiError(400,'CHECK_DATE_INVALID','The report date must match its recorded time in the delivery timezone. Check the phone clock.');
 const c=await pool.connect();let files:StoredMedia[]=[],committed=false;
 try{
  await c.query('BEGIN');const d=(await c.query('SELECT name FROM drivers WHERE public_id=$1 FOR UPDATE',[driver])).rows[0];
  if(!d)throw new ApiError(404,'DRIVER_UNAVAILABLE','Driver account is unavailable.');
  const old=(await c.query('SELECT *,check_date::text AS check_date FROM mealcart_vehicle_checks WHERE id=$1',[input.requestId])).rows[0];
  if(old){if(old.driver_id!==driver||old.check_date!==input.date||old.phase!==input.phase)throw new ApiError(409,'REQUEST_CONFLICT','This report receipt belongs to another check.');await c.query('COMMIT');committed=true;return vehicleDay(driver,input.date);}
  const routes=await dayRoutes(c,driver,input.date,true);
  if(!routes.some(p=>p.public_id===input.planId&&p.snapshot===input.planCreatedAt))throw new ApiError(409,'ROUTE_CHANGED','The report route was replaced or reassigned. Keep the saved check for office review.');
  const existing=(await c.query('SELECT id,phase,vehicle_registration FROM mealcart_vehicle_checks WHERE driver_id=$1 AND check_date=$2',[driver,input.date])).rows;
  if(existing.some(r=>r.phase===input.phase))throw new ApiError(409,'CHECK_EXISTS','This daily vehicle check is already submitted. The saved duplicate needs office review.');
  if(input.phase==='start'&&existing.some(r=>r.phase==='end'))throw new ApiError(409,'DAY_CLOSED','The day is already closed.');
  if(input.phase==='end'){
   const start=existing.find(r=>r.phase==='start');if(!start)throw new ApiError(409,'START_CHECK_REQUIRED','Submit the start-of-day vehicle check first.');
   if(start.vehicle_registration!==input.vehicleRegistration)throw new ApiError(409,'VEHICLE_CHANGED','Use the vehicle registration recorded at the start of the day.');
   if(routes.some(pending))throw new ApiError(409,'STOPS_PENDING','Complete or report every pending stop on all of today’s routes before the end-of-day check can sync.');
  }
  files=await saveEvidence(photos,input.signature,{allowNoPhotos:true});
  const images=files.filter(f=>f.kind==='photo');
  const answers=vehicleItems(input.phase).map(item=>{const a=input.answers.find(a=>a.id===item.id)!;return{...item,value:a.value,status:a.status,notes:a.notes,photoUrl:a.photoIndex===undefined?null:images[a.photoIndex].url};});
  await c.query(`INSERT INTO mealcart_vehicle_checks(id,driver_id,driver_name,check_date,phase,vehicle_registration,signer_name,signature_url,answers,recorded_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,[input.requestId,driver,d.name,input.date,input.phase,input.vehicleRegistration,input.signerName,files.find(f=>f.kind==='signature')!.url,JSON.stringify(answers),input.recordedAt]);
  for(const f of files)await c.query('INSERT INTO mealcart_vehicle_check_media(id,check_id,kind,filename,mime_type) VALUES($1,$2,$3,$4,$5)',[f.id,input.requestId,f.kind,f.filename,f.mime]);
  await linkRoutes(c,[input.requestId,...existing.map(r=>r.id)],routes);
  if(input.phase==='end')await c.query('UPDATE mealcart_route_execution SET ended_at=COALESCE(ended_at,clock_timestamp()) WHERE driver_id=$1 AND (plan_id,plan_created_at) IN (SELECT public_id,created_at::timestamptz FROM route_plans WHERE driver_id=$1 AND plan_date=$2)',[driver,input.date]);
  await c.query('COMMIT');committed=true;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});if(files.length&&!committed)try{const check=await c.query('SELECT id FROM mealcart_vehicle_checks WHERE id=$1',[input.requestId]);if(!check.rows.length)await removeMedia(files);}catch{/* An uncertain commit retains evidence. */}throw e;}finally{c.release();}
 return vehicleDay(driver,input.date);
}
export async function vehicleReports(filters:{from:string;to:string;driverId?:string;routeId?:string;page:number}){
 const rows=(await pool.query(`SELECT c.*,c.check_date::text AS check_date,EXISTS(SELECT 1 FROM mealcart_vehicle_checks e WHERE e.driver_id=c.driver_id AND e.check_date=c.check_date AND e.phase='end') AS end_received,COALESCE((SELECT jsonb_agg(r.route_snapshot ORDER BY r.plan_id) FROM mealcart_vehicle_check_routes r WHERE r.check_id=c.id),'[]'::jsonb) AS routes FROM mealcart_vehicle_checks c WHERE c.check_date BETWEEN $1 AND $2 AND ($3::text IS NULL OR c.driver_id=$3) AND ($4::text IS NULL OR EXISTS(SELECT 1 FROM mealcart_vehicle_check_routes r WHERE r.check_id=c.id AND r.plan_id=$4)) ORDER BY c.check_date DESC,c.driver_id,c.received_at DESC LIMIT 26 OFFSET $5`,[filters.from,filters.to,filters.driverId??null,filters.routeId??null,(filters.page-1)*25])).rows;
 return{rows:rows.slice(0,25),hasMore:rows.length>25};
}
export async function assertRouteCanDelete(c:Pick<PoolClient,'query'>,plan:any){
 if(plan.stop_arrivals.some((s:any)=>s.stopId!=='__DEPOT__'&&s.status!=='Pending'))throw new ApiError(409,'ROUTE_RETAINED','Recorded routes cannot be deleted. Review the route and Vehicle Check Reports instead.');
 const recorded=(await c.query(`SELECT 1 FROM mealcart_route_execution WHERE plan_id=$1 AND plan_created_at=$2::timestamptz AND started_at IS NOT NULL UNION ALL SELECT 1 FROM mealcart_vehicle_check_routes WHERE plan_id=$1 AND plan_created_at=$2::timestamptz LIMIT 1`,[plan.public_id,plan.created_at])).rows.length;
 if(recorded)throw new ApiError(409,'ROUTE_RETAINED','This route has started or has a vehicle check report and must be retained.');
}
