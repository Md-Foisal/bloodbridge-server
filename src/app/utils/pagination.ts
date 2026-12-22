import { z } from "zod";

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).catch(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).catch(10).default(10),
});

export type PageQuery = z.infer<typeof pageQuerySchema>;

export const skipFor = ({ page, limit }: PageQuery) => (page - 1) * limit;

export function paged<T>(data: T[], total: number, { page, limit }: PageQuery, extraMeta: Record<string, unknown> = {}) {
  return {
    data,
    meta: { page, limit, total, pages: Math.ceil(total / limit), ...extraMeta },
  };
}

// user text goes into a $regex, so escape it first
export const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
