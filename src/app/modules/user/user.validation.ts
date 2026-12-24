import { z } from "zod";
import { dhakaDate, isRealDate } from "../../utils/dates.js";
import { bloodGroupSchema, geoId } from "../../utils/zod.js";

// email, role and status are not here on purpose: zod drops them, so they can't be changed
export const updateMeSchema = z
  .object({
    name: z.string().trim().min(2, "Name is too short").max(60, "Name is too long").optional(),
    image: z.url({ protocol: /^https$/, error: "Avatar must be an https image link" }).max(500).optional(),
    // "" or null removes the cover photo
    coverImage: z
      .union([z.literal("").transform(() => null), z.url({ protocol: /^https$/, error: "Cover image must be an https image link" }).max(500)])
      .nullable()
      .optional(),
    bloodGroup: bloodGroupSchema.optional(),
    districtId: geoId.optional(),
    upazilaId: geoId.optional(),
    available: z.boolean({ error: "Available must be true or false" }).optional(),
    emailNearby: z.boolean({ error: "Email setting must be true or false" }).optional(),
    // "" or null removes it
    phone: z
      .union([
        z.literal("").transform(() => null),
        // digits with spaces or dashes, an optional + in front, 8 to 15 digits in all (same rule as the site)
        z
          .string()
          .trim()
          .regex(/^\+?[0-9][0-9 -]*[0-9]$/, "Phone must look like +880 1712 345678")
          .refine((v) => /^\d{8,15}$/.test(v.replace(/\D/g, "")), "Phone must have 8 to 15 digits"),
      ])
      .nullable()
      .optional(),
    // null clears it
    lastDonatedAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Last donation date must look like 2026-12-31")
      .refine(isRealDate, "Last donation date is not a real date")
      .refine((date) => date <= dhakaDate(), "Last donation date can't be in the future")
      .nullable()
      .optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), { message: "Nothing to update" })
  .refine((body) => !body.districtId || body.upazilaId, { message: "Pick an upazila for the new district", path: ["upazilaId"] });

export type UpdateMeInput = z.infer<typeof updateMeSchema>;
