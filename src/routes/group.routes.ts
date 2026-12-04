import * as customerSettings from '../services/customer-settings.service.js';
import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../utils/async-handler.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { ApiError } from "../types/api.types.js";
import { templateSchema } from "../validators/group.validator.js";
import * as service from "../services/group.service.js";
// Mounted AFTER admin/staff authentication in routes/index.ts.
export const groupRouter = Router();
groupRouter.get('/customers',asyncHandler(async(_req,res)=>res.json({ok:true,data:await customerSettings.listCustomerSettings()})));
groupRouter.put('/customers/:id/settings',validateBody(customerSettings.customerSettingsSchema),asyncHandler(async(req,res)=>res.json({ok:true,data:await customerSettings.saveCustomerSettings(req.params.id,req.body)})));
// Keep old bookmarks/API clients from recreating the retired workflow.
groupRouter.all(['/groups','/groups/*'],(_req,_res,next)=>next(new ApiError(410,'GROUPS_RETIRED','Customer groups have been replaced by individual customer settings. Use Customers.')));
groupRouter.get("/message-templates",asyncHandler(async (_req,res) => { res.json({ok:true,data:await service.listTemplates()}); }));
groupRouter.post("/message-templates",validateBody(templateSchema),asyncHandler(async (req,res) => { res.status(201).json({ok:true,data:await service.saveTemplate(req.body)}); }));
groupRouter.put("/message-templates/:id",validateBody(templateSchema),asyncHandler(async (req,res) => { res.json({ok:true,data:await service.saveTemplate(req.body,req.params.id)}); }));
groupRouter.delete("/message-templates/:id",asyncHandler(async (req,res) => { await service.deleteTemplate(req.params.id);res.status(204).send(); }));
