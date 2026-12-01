const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'../src');
function load(file,mocks={},extra={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:id=>{if(id in mocks)return mocks[id];throw Error(id)},Date,Intl,Promise,setInterval,clearInterval,console,...extra});return exports;}
const clock=load('lib/delivery-events.ts');
test('traffic uses actual driver coordinates and current time plus travel and service, preserving planned arrivals',async()=>{
 const now=new Date('2026-12-01T08:18:00Z'),requests=[];let updated;
 const execution={plan_id:'RP-0034',driver_id:'DRV-01',plan_created_at:'snapshot',route_version:1,route_depot_id:'DEP-01',via_points:[],stop_arrivals:[{stopId:'STP-J1',seq:1,status:'Pending',arrivalSecondsFromMidnight:28680,liveEtaSeconds:28680},{stopId:'STP-J2',seq:2,status:'Pending',arrivalSecondsFromMidnight:32520,liveEtaSeconds:32520}]};
 const pool={query:async(sql,args)=>{
  if(sql.includes('SELECT e.*'))return{rows:[execution]};
  if(sql.includes('SELECT lat,lng FROM mealcart_driver_locations'))return{rows:[{lat:7.253,lng:80.446}]};
  if(sql.includes('SELECT stop_duration_minutes'))return{rows:[{stop_duration_minutes:7}]};
  if(sql.includes('SELECT p.lat,p.lng'))return{rows:[{lat:-38,lng:145}]};
  if(sql.includes('SELECT latitude AS lat'))return{rows:[{lat:7.22,lng:80.19}]};
  if(sql.includes('RETURNING request_count'))return{rows:[{request_count:1}],rowCount:1};
  if(sql.includes('UPDATE route_plans p')){updated=JSON.parse(args[3]);return{rowCount:1,rows:[]};}return{rows:[],rowCount:1};
 }};
 const service=load('services/traffic-eta.service.ts',{'./job-notification-source.service.js':{routeJob:async()=>({do_number:'DO1'})},'../db/pool.js':{pool},'../config/env.js':{env:{GOOGLE_MAPS_API_KEY:'test-key'}},'../config/delivery-messaging.js':{messaging:{DELIVERY_TIMEZONE:'Australia/Melbourne',ETA_REFRESH_SECONDS:300,ETA_MAX_REQUESTS_PER_ROUTE_DAY:120}},'../lib/delivery-events.js':clock},{fetch:async(url,options)=>{requests.push(JSON.parse(options.body));return{ok:true,json:async()=>({routes:[{legs:[{duration:'540s'},{duration:'1200s'}]}]})}},AbortSignal});
 await service.refreshTrafficEtas(now);
 assert.equal(requests[0].origin.location.latLng.latitude,7.253);assert.equal(requests[0].origin.location.latLng.longitude,80.446);assert.equal(requests[0].departureTime,now.toISOString());assert.equal(requests[0].routingPreference,'TRAFFIC_AWARE');
 const current=clock.localClock(now,'Australia/Melbourne').seconds;
 assert.equal(updated[0].liveEtaSeconds,current+540);assert.equal(updated[1].liveEtaSeconds,current+540+420+1200);assert.equal(updated[0].arrivalSecondsFromMidnight,28680);assert.equal(updated[0].liveEtaUpdatedAt,now.toISOString());assert.equal(updated[0].liveEtaSource,'Google traffic');assert.equal(clock.localClock(now,'Asia/Colombo').seconds,13*3600+48*60);
});
function workerFixture({locked=true,fail=false,enabled=true}={}){const calls=[];const client={query:async sql=>{calls.push(sql);return{rows:[{locked}]};},release:()=>calls.push('release')};const module=load('workers/traffic-eta.ts',{'../db/pool.js':{pool:{connect:async()=>client}},'../config/delivery-messaging.js':{messaging:{LIVE_ETA_ENABLED:enabled,NOTIFICATIONS_ENABLED:false}},'../services/traffic-eta.service.js':{refreshTrafficEtas:async()=>{calls.push('eta');if(fail)throw Error('routing unavailable');}},'../utils/logger.js':{logger:{info:()=>{},error:()=>{}}}});return{module,calls};}
test('ETA runs independently of notifications and releases its lock',async()=>{const f=workerFixture();await f.module.runTrafficEtaTick();assert(f.calls.includes('eta'));assert(f.calls.some(s=>s.includes('pg_advisory_unlock')));assert.equal(f.calls.at(-1),'release');});
test('another worker holding the lock prevents duplicate routing calls',async()=>{const f=workerFixture({locked:false});await f.module.runTrafficEtaTick();assert(!f.calls.includes('eta'));assert.equal(f.calls.at(-1),'release');});
test('routing failures release the connection and explicit disable makes no calls',async()=>{const f=workerFixture({fail:true});await assert.rejects(f.module.runTrafficEtaTick(),/routing unavailable/);assert(f.calls.some(s=>s.includes('pg_advisory_unlock')));assert.equal(f.calls.at(-1),'release');const off=workerFixture({enabled:false});await off.module.runTrafficEtaTick();assert.equal(off.calls.length,0);});
test('loop starts immediately, does not overlap and waits for shutdown',async()=>{
 let callback,release,calls=0;const pending=new Promise(r=>{release=r});
 const module=load('workers/traffic-eta.ts',{'../db/pool.js':{},'../config/delivery-messaging.js':{messaging:{}},'../services/traffic-eta.service.js':{},'../utils/logger.js':{}},{setInterval:fn=>{callback=fn;return{unref(){}};},clearInterval:()=>{}});
 const stop=module.createEtaLoop(async()=>{calls++;await pending},()=>{});await Promise.resolve();callback();await Promise.resolve();assert.equal(calls,1);const stopping=stop();release();await stopping;callback();await Promise.resolve();assert.equal(calls,1);
});
