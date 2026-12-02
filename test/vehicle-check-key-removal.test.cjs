const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(require('node:path').join(__dirname,'../src/lib/vehicle-checks.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{module:m,exports:m.exports,Set,Number,Error});
const {vehicleItems,checkAnswers}=m.exports;
test('new checks omit store keys, retain fuel and accept legacy key evidence',()=>{
 assert(!vehicleItems('start').some(i=>i.id==='keys'));assert(!vehicleItems('end').some(i=>/shop keys/i.test(i.label)));
 const answers=vehicleItems('start').map((i,n)=>({id:i.id,notes:'',...(i.kind==='count'?{value:0}:i.kind==='status'?{status:'pass',photoIndex:0}:{photoIndex:n-1})}));
 checkAnswers('start',answers,5);checkAnswers('start',[...answers,{id:'keys',status:'pass',notes:'',photoIndex:5}],6);
 assert.throws(()=>checkAnswers('start',answers.filter(a=>a.id!=='front'),4),/exactly once/);
});
