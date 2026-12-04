const {test}=require('node:test'),assert=require('node:assert/strict'),ts=require('typescript'),fs=require('fs'),vm=require('vm');
function harness({temperatureRequired=false,barcodes=['BOX-1','BOX-2'],recorded=[]}={}){
 const queries=[],snapshot='2026-12-01T00:00:00.000000Z',plan={public_id:'RP1',driver_id:'DRV1',created_at:snapshot,route_version:1,status:'Planned',stop_arrivals:[{seq:1,stopId:'STP-J10',status:'Pending'}]},job={id:10,do_number:'DO10',barcodes,status:'pending'};
 let receipt,saved=0;const c={release(){},async query(sql,args=[]){queries.push({sql,args});
 if(sql.includes('FROM route_plans'))return{rows:[plan]};
 if(sql.includes('SELECT s.record_temperature'))return{rows:[{record_temperature:temperatureRequired}]};
 if(sql.includes('FROM jobs WHERE'))return{rows:[job]};
 if(sql.includes('FROM mealcart_parcel_scans'))return{rows:recorded.map(barcode=>({barcode,scanned_at:new Date()}))};
 if(sql.startsWith('SELECT')&&sql.includes('FROM mealcart_delivery_completions'))return{rows:receipt?[receipt]:[]};
 if(sql.startsWith('INSERT INTO mealcart_delivery_completions')){receipt={id:args[0],driver_id:'DRV1',plan_id:'RP1',stop_seq:1,job_id:10,plan_created_at:snapshot,photos:JSON.parse(args[7]),signature_url:args[8],expected_barcodes:JSON.parse(args[9]),proof_metadata:JSON.parse(args[10]),completed_at:new Date()};return{rows:[receipt]};}
 if(sql.startsWith('UPDATE route_plans'))Object.assign(plan.stop_arrivals[0],JSON.parse(args[1]));
 return{rows:[]};}};
 const mocks={'../db/pool.js':{pool:{connect:async()=>c,query:c.query}},'./collection-proof.service.js':{},'./completion-reconciliation.service.js':{repairRouteReceipt:async()=>receipt??null,canAttachMissingProof:async()=>true},'./proof-storage.service.js':{saveEvidence:async photos=>{saved++;return[...photos.map((_,i)=>({id:'photo-'+i,kind:'photo',url:'photo-'+i,filename:'photo-'+i+'.jpg',mime:'image/jpeg'})),{id:'sig',kind:'signature',url:'signature',filename:'sig.png',mime:'image/png'}]},removeMedia:async()=>{}}};
 const cache={};function load(file){if(cache[file])return cache[file];const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/'+file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,require:id=>{if(id in mocks)return mocks[id];if(id==='../lib/completion-location.js')return load('lib/completion-location.ts');if(id==='../types/api.types.js')return load('types/api.types.ts');if(id==='../validators/delivery-proof.validator.js')return load('validators/delivery-proof.validator.ts');if(id==='./completion-requirements.service.js')return load('services/completion-requirements.service.ts');return require(id)},Date,JSON,Map,Set,Buffer});return cache[file]=module.exports;}
 const service=load('services/delivery-proof.service.ts'),validator=load('validators/delivery-proof.validator.ts');
 const input={stopId:'STP-J10',doNumber:'DO10',version:1,requestId:'test-receipt',recipientName:'Test Customer',scanMode:'scanned',signature:{strokes:[Array.from({length:8},(_,i)=>[i/10,i/10])]}};
 return{input,queries,validator,run:photos=>service.completeWithProof('DRV1','RP1',1,input,photos),receipt:()=>receipt,saved:()=>saved};
}
test('customer temperature requirement blocks completion even when all parcels are scanned',async()=>{
 const h=harness({temperatureRequired:true,recorded:['BOX-1','BOX-2']});await assert.rejects(h.run([Buffer.from('delivery'),Buffer.from('delivery2'),Buffer.from('delivery3')]),e=>e.code==='TEMPERATURE_REQUIRED');assert.equal(h.saved(),0);assert(!h.queries.some(q=>q.sql.startsWith('UPDATE')));
});
test('scan-free completion enforces temperature and records real scan state without inventing scans',async()=>{
 const h=harness({temperatureRequired:true});h.input.scanMode='without_scanning';await assert.rejects(h.run([Buffer.from('delivery'),Buffer.from('delivery2'),Buffer.from('delivery3')]),e=>e.code==='TEMPERATURE_REQUIRED');
 h.input.temperatureCelsius=3.5;h.input.temperaturePhotoIndex=3;const result=await h.run([Buffer.from('delivery'),Buffer.from('delivery2'),Buffer.from('delivery3'),Buffer.from('thermometer')]);
 assert.equal(result.status,'Completed');assert.equal(result.scannedCount,0);assert(result.barcodes.every(b=>b.status==='Pending'));assert(!h.queries.some(q=>q.sql.startsWith('INSERT INTO mealcart_parcel_scans')));
 assert.deepEqual(h.receipt().photos,['photo-0','photo-1','photo-2']);assert.equal(h.receipt().proof_metadata.temperaturePhotoUrl,'photo-3');assert.equal(h.receipt().proof_metadata.recipientName,'Test Customer');assert.equal(h.receipt().proof_metadata.signatureRole,'customer');assert.equal(h.receipt().proof_metadata.scanMode,'without_scanning');assert.equal(result.proof.temperatureCelsius,3.5);
 const replay=await h.run([]);assert.equal(replay.proof.completionId,'test-receipt');assert.equal(h.saved(),1);
});
test('normal completion still requires every saved parcel scan',async()=>{
 const h=harness();await assert.rejects(h.run([Buffer.from('delivery'),Buffer.from('delivery2'),Buffer.from('delivery3')]),e=>e.code==='PARCELS_MISSING');assert.equal(h.saved(),0);
});
test('jobs without usable barcodes can complete through the explicit bypass only',async()=>{
 const h=harness({barcodes:[]});await assert.rejects(h.run([Buffer.from('delivery'),Buffer.from('delivery2'),Buffer.from('delivery3')]),e=>e.code==='BARCODES_NOT_CONFIGURED');h.input.scanMode='without_scanning';assert.equal((await h.run([Buffer.from('delivery'),Buffer.from('delivery2'),Buffer.from('delivery3')])).status,'Completed');
});
test('temperature photo must be separate from at least one delivery photo',async()=>{
 const h=harness({temperatureRequired:true});h.input.scanMode='without_scanning';h.input.temperatureCelsius=0;h.input.temperaturePhotoIndex=0;await assert.rejects(h.run([Buffer.from('only-photo')]),e=>e.code==='TEMPERATURE_PHOTO_INVALID');assert.equal(h.saved(),0);
});
test('HTTP rejects missing customer name, missing signature and invalid temperatures',()=>{
 const h=harness(),body={...h.input,requestId:'12345678-1234-4123-8123-123456789012',signature:JSON.stringify(h.input.signature)};
 assert(h.validator.proofSchema.safeParse(body).success);for(const patch of [{recipientName:''},{recipientName:undefined},{signature:JSON.stringify({strokes:[]})},{temperatureCelsius:'not a temperature'},{temperatureCelsius:201},{scanMode:'auto'}])assert(!h.validator.proofSchema.safeParse({...body,...patch}).success);
 assert(h.validator.proofSchema.safeParse({...body,temperatureCelsius:'0',temperaturePhotoIndex:'1'}).success);
});
