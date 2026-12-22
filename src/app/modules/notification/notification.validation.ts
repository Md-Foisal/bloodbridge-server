import { z } from "zod";

export const notificationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).catch(20).default(20),
});
