const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
class ApiError extends Error{constructor(status,code,message){super(message);this.code=code;}}
const m={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/services/completion-requirements.service.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{module:m,exports:m.exports,require:id=>id==='../types/api.types.js'?{ApiError}:{assessLocation(){}},Error});const {validateCompletionEvidence}=m.exports;
test('server requires at least three completion photos and still limits completion photos to six',()=>{
 for(const n of [0,1,2,7])assert.throws(()=>validateCompletionEvidence({},Array(n).fill(Buffer.from('image')),false),e=>e.code==='PHOTOS_REQUIRED');for(const n of [3,6])validateCompletionEvidence({},Array(n).fill(Buffer.from('image')),false);
});
test('temperature evidence is separate from the three-photo minimum',()=>{
 assert.throws(()=>validateCompletionEvidence({temperatureCelsius:3,temperaturePhotoIndex:2},Array(3).fill(Buffer.from('image')),true),e=>e.code==='PHOTOS_REQUIRED');validateCompletionEvidence({temperatureCelsius:3,temperaturePhotoIndex:3},Array(4).fill(Buffer.from('image')),true);
});
