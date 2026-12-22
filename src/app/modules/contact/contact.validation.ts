import { z } from "zod";

export const contactSchema = z.object({
  name: z.string({ error: "Name is required" }).trim().min(2, "Name is too short").max(80, "Name is too long"),
  email: z.email({ error: "Enter a valid email" }).trim().toLowerCase().max(120),
  message: z
    .string({ error: "Message is required" })
    .trim()
    .min(10, "Message must be at least 10 characters")
    .max(2000, "Message must be at most 2000 characters"),
});

export type ContactInput = z.infer<typeof contactSchema>;
