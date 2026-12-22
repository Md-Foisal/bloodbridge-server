import { z } from "zod";
import { geoId, optionalQuery } from "../../utils/zod.js";

export const upazilaQuerySchema = z.object({
  districtId: optionalQuery(geoId),
});
