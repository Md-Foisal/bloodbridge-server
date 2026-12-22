import { z } from "zod";
import { ROLES, USER_STATUSES } from "../../utils/constants.js";
import { pageQuerySchema } from "../../utils/pagination.js";
import { optionalQuery } from "../../utils/zod.js";

export const userListQuerySchema = pageQuerySchema.extend({
  status: optionalQuery(z.enum(USER_STATUSES, { error: "Status filter must be active or blocked" })),
  role: optionalQuery(z.enum(ROLES, { error: "Unknown role filter" })),
  search: optionalQuery(z.string().trim().max(80)),
});

export const userStatusSchema = z.object({
  status: z.enum(USER_STATUSES, { error: "Status must be active or blocked" }),
});

export const userRoleSchema = z.object({
  role: z.enum(ROLES, { error: "Role must be donor, volunteer or admin" }),
});
