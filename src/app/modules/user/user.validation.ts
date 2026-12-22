import { z } from "zod";
import { bloodGroupSchema, geoId } from "../../utils/zod.js";

// email, role and status are not here on purpose: zod drops them, so they can't be changed
export const updateMeSchema = z
  .object({
    name: z.string().trim().min(2, "Name is too short").max(60, "Name is too long").optional(),
    image: z.url({ protocol: /^https$/, error: "Avatar must be an https image link" }).max(500).optional(),
    bloodGroup: bloodGroupSchema.optional(),
    districtId: geoId.optional(),
    upazilaId: geoId.optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), { message: "Nothing to update" })
  .refine((body) => !body.districtId || body.upazilaId, { message: "Pick an upazila for the new district", path: ["upazilaId"] });

export type UpdateMeInput = z.infer<typeof updateMeSchema>;
