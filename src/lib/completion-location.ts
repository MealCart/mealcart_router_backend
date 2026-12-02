export const DELIVERY_RADIUS_METRES=200;
export type LocationCapture={latitude?:number;longitude?:number;accuracyMeters?:number;capturedAt?:string;unavailableReason?:string;warningAcknowledged?:boolean};
export function coordinate(value:unknown,limit:number):number|null{if(value===null||value===undefined||value==='')return null;const n=Number(value);return Number.isFinite(n)&&Math.abs(n)<=limit?n:null;}
export function distanceMetres(a:{latitude:number;longitude:number},b:{latitude:number;longitude:number}){const r=Math.PI/180,dlat=(b.latitude-a.latitude)*r,dlng=(b.longitude-a.longitude)*r;const h=Math.sin(dlat/2)**2+Math.cos(a.latitude*r)*Math.cos(b.latitude*r)*Math.sin(dlng/2)**2;return 6371000*2*Math.asin(Math.sqrt(Math.min(1,h)));}
export function assessLocation(capture:LocationCapture|undefined,target:{latitude:unknown;longitude:unknown},completedAt:string){
 const latitude=coordinate(capture?.latitude,90),longitude=coordinate(capture?.longitude,180),expectedLat=coordinate(target.latitude,90),expectedLng=coordinate(target.longitude,180);
 const actual=latitude!==null&&longitude!==null?{latitude,longitude,accuracyMeters:capture?.accuracyMeters??null,capturedAt:capture?.capturedAt??null}:null;
 const expected=expectedLat!==null&&expectedLng!==null?{latitude:expectedLat,longitude:expectedLng}:null;
 const age=capture?.capturedAt?Math.abs(Date.parse(completedAt)-Date.parse(capture.capturedAt)):Infinity;
 const distance=actual&&expected?distanceMetres(actual,expected):null;
 const status=!actual||!Number.isFinite(age)||age>300000?'unavailable':!expected?'address_unavailable':distance!>DELIVERY_RADIUS_METRES?'outside_radius':capture?.accuracyMeters===undefined||capture.accuracyMeters>100?'inaccurate':'within_radius';
 const detail=status==='within_radius'?'GPS recorded within the delivery radius.':status==='outside_radius'?'Completed outside the delivery radius after a location warning.':status==='address_unavailable'?'The saved address has no valid coordinates; distance could not be verified.':status==='inaccurate'?'GPS accuracy is insufficient to verify the delivery location.':capture?.unavailableReason||'A fresh GPS location was not recorded.';
 return{status,radiusMetres:DELIVERY_RADIUS_METRES,actual,expected,distanceMetres:distance===null?null:Math.round(distance),warningAcknowledged:capture?.warningAcknowledged===true,detail};
}
