import { z } from "zod";
import { pageQuerySchema } from "../../utils/pagination.js";
import { optionalQuery } from "../../utils/zod.js";
import { STORY_ROLES, STORY_STATUSES } from "./story.interface.js";

export const storySchema = z.object({
  role: z.enum(STORY_ROLES, { error: "Pick donor, family or volunteer" }),
  quote: z
    .string({ error: "Write your story" })
    .trim()
    .min(40, "Write at least 40 characters")
    .max(320, "Keep it under 320 characters"),
  requestId: z.string().regex(/^[0-9a-f]{24}$/i, "Pick one of your finished requests").optional(),
});

export const storyStatusSchema = z.object({
  status: z.enum(STORY_STATUSES, { error: "Status must be pending, published or hidden" }),
});

export const storyAdminQuery = pageQuerySchema.extend({
  status: optionalQuery(z.enum(STORY_STATUSES, { error: "Unknown status filter" })),
});

export type StoryInput = z.infer<typeof storySchema>;
