import { z } from "zod";
import { pageQuerySchema } from "../../utils/pagination.js";
import { optionalQuery } from "../../utils/zod.js";
import { CONTACT_STATUSES, CONTACT_TOPICS } from "./contact.interface.js";

export const contactSchema = z.object({
  name: z.string({ error: "Name is required" }).trim().min(2, "Name is too short").max(80, "Name is too long"),
  email: z.email({ error: "Enter a valid email" }).trim().toLowerCase().max(120),
  topic: z.enum(CONTACT_TOPICS, { error: "Topic must be donating, request, site or other" }).default("other"),
  message: z
    .string({ error: "Message is required" })
    .trim()
    .min(10, "Message must be at least 10 characters")
    .max(2000, "Message must be at most 2000 characters"),
});

export const contactStatusSchema = z.object({
  status: z.enum(CONTACT_STATUSES, { error: "Status must be new or handled" }),
});

export const contactListQuery = pageQuerySchema.extend({
  status: optionalQuery(z.enum(CONTACT_STATUSES, { error: "Unknown status filter" })),
});

export type ContactInput = z.infer<typeof contactSchema>;
