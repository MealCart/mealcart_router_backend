import { z } from "zod";
export const deliveryEvents = ["Scheduled Delivery Reminder", "Delivery ETA — One Hour", "Delivery Failed", "Delivery Completed", "Daily Schedule Update"] as const;
export const templateSchema = z.object({
 name: z.string().trim().min(1).max(120), description: z.string().max(2000).default(""),
 channel: z.enum(["SMS", "Email"]), event: z.enum(deliveryEvents),
 subject: z.string().max(500).default(""), body: z.string().trim().min(1).max(10000),
 status: z.enum(["Active", "Inactive"]),
 daysBefore: z.number().int().min(0).max(60).nullable().optional(),
 sendTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
}).strict().superRefine((value, ctx) => {
 if(value.event==='Scheduled Delivery Reminder'){
  if(value.daysBefore==null)ctx.addIssue({code:z.ZodIssueCode.custom,path:['daysBefore'],message:'Days before delivery is required'});
  if(!value.sendTime)ctx.addIssue({code:z.ZodIssueCode.custom,path:['sendTime'],message:'Reminder send time is required'});
 }else if(value.event==='Daily Schedule Update'){
  if(value.daysBefore!=null)ctx.addIssue({code:z.ZodIssueCode.custom,path:['daysBefore'],message:'Daily updates always use the scheduled day'});
  if(!value.sendTime)ctx.addIssue({code:z.ZodIssueCode.custom,path:['sendTime'],message:'Daily send time is required'});
 }else if(value.daysBefore!=null||value.sendTime!=null)ctx.addIssue({code:z.ZodIssueCode.custom,path:['event'],message:'Timing applies only to scheduled reminders and daily updates'});
 if (value.channel !== "SMS" && !value.subject.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["subject"], message: "Email subject is required" });
});
export type TemplateInput = z.infer<typeof templateSchema>;
