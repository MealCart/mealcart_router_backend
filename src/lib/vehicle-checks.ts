export type CheckPhase='start'|'end';
export type CheckItem={id:string;label:string;kind:'count'|'status'|'photo';required:boolean;help:string};
export const vehicleItems=(phase:CheckPhase):CheckItem[]=>phase==='start'?[
 {id:'crates',label:'Number of crates taking out',kind:'count',required:true,help:'How many crates are you taking out for the day?'},
 {id:'keys',label:'Keys — store keys',kind:'status',required:true,help:'Confirm the store keys issued to you. List the stores in notes. Use Not applicable if no keys were issued.'},
 {id:'fuel',label:'Fuel card',kind:'status',required:true,help:'Photograph the fuel card and confirm its status. Contractor drivers may select Not applicable.'},
 {id:'front',label:'Vehicle front',kind:'photo',required:true,help:'Take or upload a clear photo of the vehicle front.'},
 {id:'left',label:'Vehicle left side',kind:'photo',required:true,help:'Take or upload a clear photo of the left side.'},
 {id:'rear',label:'Vehicle rear',kind:'photo',required:true,help:'Take or upload a clear photo of the vehicle rear.'},
 {id:'right',label:'Vehicle right side',kind:'photo',required:true,help:'Take or upload a clear photo of the right side.'},
]:[
 {id:'crates',label:'Number of crates returned',kind:'count',required:true,help:'How many crates have you returned at the end of the day?'},
 {id:'keys_fuel',label:'Fuel card and shop keys',kind:'status',required:true,help:'Confirm the fuel card and keys have been returned. Explain any failure or Not applicable selection.'},
 ...(['front','left','rear','right'] as const).map(id=>({id,label:`Vehicle ${id==='rear'?'rear':id==='front'?'front':id+' side'}`,kind:'photo' as const,required:false,help:'Add a photo and note any new damage.'})),
];
export type CheckAnswer={id:string;value?:number;status?:'pass'|'fail'|'not_applicable';notes:string;photoIndex?:number};
export function checkAnswers(phase:CheckPhase,answers:CheckAnswer[],photoCount:number){
 const items=vehicleItems(phase),ids=new Set(answers.map(a=>a.id));
 if(ids.size!==answers.length||answers.length!==items.length||answers.some(a=>!items.some(i=>i.id===a.id)))throw Error('Complete every checklist item exactly once.');
 const photos=new Set<number>();
 for(const item of items){const a=answers.find(a=>a.id===item.id)!;
  if(item.kind==='count'&&(!Number.isSafeInteger(a.value)||a.value!<0||a.value!>100000))throw Error(`Enter a whole number between 0 and 100,000 for ${item.label}.`);
  if(item.kind==='status'&&!['pass','fail','not_applicable'].includes(a.status??''))throw Error(`Choose a status for ${item.label}.`);
  if(item.kind==='status'&&a.status!=='pass'&&a.notes.trim().length<3)throw Error(`Explain the ${a.status==='fail'?'failure':'Not applicable selection'} for ${item.label}.`);
  if(item.id==='fuel'&&a.status==='pass'&&a.photoIndex===undefined)throw Error('A photo of the fuel card is required when it is present.');
  if(item.kind==='photo'&&item.required&&a.photoIndex===undefined)throw Error(`A photo of ${item.label.toLowerCase()} is required.`);
  if(a.photoIndex!==undefined){if(!Number.isSafeInteger(a.photoIndex)||a.photoIndex<0||a.photoIndex>=photoCount||photos.has(a.photoIndex))throw Error('Every attached photo must belong to exactly one checklist item.');photos.add(a.photoIndex);}
 }
 if(photos.size!==photoCount)throw Error('An attached photo is not assigned to a checklist item.');
}
