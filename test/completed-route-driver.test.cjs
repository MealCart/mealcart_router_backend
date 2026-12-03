const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript');
class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
function setup(statuses,version=3){
 const row={driver_id:'D1',route_version:3,public_id:'RP-0034',plan_date:'2026-12-03',stop_arrivals:[...statuses.map((status,i)=>({stopId:'STP-J'+i,status})),{stopId:'__DEPOT__',status:'Pending'}]},queries=[];
 const client={release(){},async query(sql,args){queries.push(sql);if(sql==='SELECT driver_id FROM route_plans WHERE public_id=$1')return{rows:[{driver_id:'D1'}]};if(sql.includes('FROM drivers'))return{rows:[{public_id:'D1',status:'Active',depot_id:'DEP1'},{public_id:'D2',status:'Active'}]};if(sql.startsWith('SELECT *,plan_date::text'))return{rows:[row]};return{rows:[]};}};
 const m={exports:{}},mocks={'./vehicle-check.service.js':{assertRouteCanDelete:async()=>{}},'../db/pool.js':{pool:{connect:async()=>client}},'../types/api.types.js':{ApiError},'../models/route-plan.model.js':{toPublic:()=>{}}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/services/route-management.service.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:m,exports:m.exports,require:id=>mocks[id]??(()=>{throw Error(id)})()});
 return{queries,run:(driver='D2')=>m.exports.manageRoute('RP-0034',version,driver)};
}
for(const statuses of [['Completed'],['Failed','Failed'],['Completed','Failed','Skipped']])test('completed outcomes block driver reassignment before any evidence/session/audit writes: '+statuses,async()=>{
 const s=setup(statuses);await assert.rejects(s.run(),e=>e.status===409&&e.code==='ROUTE_COMPLETED');assert(s.queries.some(q=>q.includes('FOR UPDATE')));assert(s.queries.includes('ROLLBACK'));assert(!s.queries.some(q=>/^(INSERT|UPDATE|DELETE)/.test(q)));
});
test('pending stops still allow transfer and retain existing audit/session flow',async()=>{const s=setup(['Completed','Pending']);const result=await s.run();assert.equal(result.driverId,'D2');assert(s.queries.some(q=>q.startsWith('UPDATE route_plans SET driver_id')));assert(s.queries.includes('COMMIT'));});
test('empty/depot-only routes are not marked completed by the new rule',async()=>{const s=setup([]);await s.run();assert(s.queries.includes('COMMIT'));});
test('stale route versions remain rejected before transfer',async()=>{const s=setup(['Pending'],2);await assert.rejects(s.run(),e=>e.code==='ROUTE_CHANGED');assert(!s.queries.some(q=>/^(INSERT|UPDATE|DELETE)/.test(q)));});
test('same-driver requests cannot bypass the completed-route guard',async()=>{const s=setup(['Failed']);await assert.rejects(s.run('D1'),e=>e.code==='ROUTE_COMPLETED');});
