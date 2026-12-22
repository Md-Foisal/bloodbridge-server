import type { Request, Response } from "express";
import { parse } from "../../utils/parse.js";
import { geoService } from "./geo.service.js";
import { upazilaQuerySchema } from "./geo.validation.js";

// the list never changes, let browsers and the vercel cdn keep it for a day
const CACHE = "public, max-age=86400, s-maxage=86400";

export const geoController = {
  districts(_req: Request, res: Response) {
    res.set("Cache-Control", CACHE).json({ data: geoService.districts() });
  },
  upazilas(req: Request, res: Response) {
    const { districtId } = parse(upazilaQuerySchema, req.query);
    res.set("Cache-Control", CACHE).json({ data: geoService.upazilas(districtId) });
  },
};
