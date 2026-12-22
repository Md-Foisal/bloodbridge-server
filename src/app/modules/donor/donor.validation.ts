import { z } from "zod";
import { bloodGroupQuery, geoId, optionalQuery } from "../../utils/zod.js";

export const donorSearchSchema = z.object({
  bloodGroup: bloodGroupQuery,
  districtId: optionalQuery(geoId),
  upazilaId: optionalQuery(geoId),
});

export type DonorSearch = z.infer<typeof donorSearchSchema>;
