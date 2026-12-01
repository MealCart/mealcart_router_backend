import {pool} from '../db/pool.js';
import {messaging} from '../config/delivery-messaging.js';
import {refreshTrafficEtas} from '../services/traffic-eta.service.js';
import {logger} from '../utils/logger.js';

/** One shared lock also used by the optional notification worker. */
export async function runTrafficEtaTick(){
 if(!messaging.LIVE_ETA_ENABLED)return;
 const client=await pool.connect();let locked=false;
 try{
  locked=(await client.query('SELECT pg_try_advisory_lock(740321,10) AS locked')).rows[0].locked;
  if(locked)await refreshTrafficEtas();
 }finally{try{if(locked)await client.query('SELECT pg_advisory_unlock(740321,10)');}finally{client.release();}}
}

export function createEtaLoop(tick:()=>Promise<void>,report:(error:unknown)=>void,intervalMs=30000){
 let stopped=false,running:Promise<void>|null=null;
 const run=()=>{
  if(stopped||running)return;
  running=Promise.resolve().then(tick).catch(error=>{report(error);}).finally(()=>{running=null;});
 };
 const timer=setInterval(run,intervalMs);timer.unref();run();
 return async()=>{stopped=true;clearInterval(timer);await running;};
}

/** Live ETA must run even when SMS/email notifications are disabled. */
export function startTrafficEtaWorker(){
 if(!messaging.LIVE_ETA_ENABLED){logger.info('Live ETA worker disabled by LIVE_ETA_ENABLED=false');return async()=>{};}
 logger.info('Live ETA worker enabled independently of notifications');
 return createEtaLoop(runTrafficEtaTick,error=>logger.error({err:error},'Live ETA tick failed'));
}
