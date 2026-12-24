import { z } from "zod";
import { pageQuerySchema } from "../../utils/pagination.js";
import { bloodGroupQuery, geoId, optionalQuery } from "../../utils/zod.js";

const flag = optionalQuery(z.enum(["true", "false", "1", "0"], { error: "includeCompatible must be true or false" })).transform(
  (v) => v === "true" || v === "1",
);

export const donorSearchSchema = pageQuerySchema.extend({
  bloodGroup: bloodGroupQuery,
  districtId: optionalQuery(geoId),
  upazilaId: optionalQuery(geoId),
  // also people whose group can be given to this one (B- for a B+ patient, and O-, O+)
  includeCompatible: flag,
});

export type DonorSearch = z.infer<typeof donorSearchSchema>;
