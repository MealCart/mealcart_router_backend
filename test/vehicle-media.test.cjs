const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),ts=require('typescript'),sharp=require('sharp');
class ApiError extends Error{constructor(status,code,message){super(message);this.status=status;this.code=code;}}
test('vehicle signatures and photos use real image encoding; an end check may have no optional photos',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'mealcart-vehicle-evidence-')),old=process.env.UPLOAD_DIR;process.env.UPLOAD_DIR=temp;
 try{
  const m={exports:{}};vm.runInNewContext(ts.transpileModule(await fs.readFile(path.join(__dirname,'../src/services/proof-storage.service.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{module:m,exports:m.exports,require:id=>id==='../types/api.types.js'?{ApiError}:require(id),process,Buffer});
  const {saveEvidence,removeMedia}=m.exports,signature={strokes:[Array.from({length:8},(_,i)=>[i/10,i/10])]};
  await assert.rejects(saveEvidence([],signature),e=>e.code==='PHOTOS_REQUIRED');
  const end=await saveEvidence([],signature,{allowNoPhotos:true});assert.equal(end.length,1);assert.equal(end[0].kind,'signature');assert.equal((await sharp(await fs.readFile(path.join(temp,end[0].filename))).metadata()).format,'png');await removeMedia(end);
  const image=await sharp({create:{width:200,height:200,channels:3,background:{r:200,g:210,b:220}}}).png().toBuffer(),start=await saveEvidence(Array.from({length:4},()=>image),signature,{allowNoPhotos:true});assert.equal(start.length,5);assert.equal(new Set(start.map(f=>f.id)).size,5);for(const f of start)assert.equal((await sharp(await fs.readFile(path.join(temp,f.filename))).metadata()).format,f.kind==='photo'?'jpeg':'png');await removeMedia(start);assert.equal((await fs.readdir(temp)).length,0);
 }finally{if(old===undefined)delete process.env.UPLOAD_DIR;else process.env.UPLOAD_DIR=old;await fs.rm(temp,{recursive:true,force:true});}
});
