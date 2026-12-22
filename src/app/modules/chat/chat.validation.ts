import { z } from "zod";

export const chatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "model"], { error: "Role must be user or model" }),
        text: z.string().trim().min(1, "Message can't be empty").max(1000, "Keep each message under 1000 characters"),
      }),
      { error: "messages must be a list" },
    )
    .min(1, "Send at least one message")
    .max(30, "This conversation is too long, start a new one")
    .refine((list) => list.at(-1)?.role === "user", "The last message has to be from the user"),
});
