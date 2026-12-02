import {Router} from 'express';
import {z} from 'zod';
import {asyncHandler} from '../utils/async-handler.js';
import {proofUpload} from '../middleware/proof-upload.middleware.js';
import {checkInputSchema} from '../validators/vehicle-check.validator.js';
import {vehicleDay,submitVehicleCheck,vehicleReports} from '../services/vehicle-check.service.js';
import {ApiError} from '../types/api.types.js';
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v);
export const mobileVehicleRouter=Router();
mobileVehicleRouter.get('/vehicle-checks/day',asyncHandler(async(req,res)=>{const parsed=date.safeParse(req.query.date);if(!parsed.success)throw new ApiError(400,'BAD_DATE','Use a valid YYYY-MM-DD date.');res.set('Cache-Control','no-store');res.json({ok:true,data:await vehicleDay(res.locals.driver.id,parsed.data)});}));
mobileVehicleRouter.post('/vehicle-checks',proofUpload,asyncHandler(async(req,res)=>{
 try{
  let data;try{data=JSON.parse(req.body.report);}catch{throw new ApiError(400,'INVALID_CHECK','Invalid vehicle check data.');}
  const parsed=checkInputSchema.safeParse(data);if(!parsed.success)throw new ApiError(400,'INVALID_CHECK',parsed.error.issues[0]?.message??'Invalid vehicle check.');
  const photos=((req.files as Express.Multer.File[]|undefined)??[]).map(f=>f.buffer);
  res.json({ok:true,data:await submitVehicleCheck(res.locals.driver.id,parsed.data,photos)});
 }finally{res.locals.releaseProofSlot?.();}
}));
export const adminVehicleRouter=Router();
adminVehicleRouter.get('/vehicle-checks',asyncHandler(async(req,res)=>{
 const parsed=z.object({from:date,to:date,driverId:z.string().max(100).optional(),routeId:z.string().max(100).optional(),page:z.coerce.number().int().min(1).max(100000).default(1)}).strict().safeParse(req.query);
 if(!parsed.success||parsed.data.from>parsed.data.to)throw new ApiError(400,'BAD_FILTER','Choose a valid report date range.');
 res.set('Cache-Control','no-store');res.json({ok:true,data:await vehicleReports(parsed.data)});
}));
