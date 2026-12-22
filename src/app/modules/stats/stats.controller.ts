import type { Request, Response } from "express";
import { z } from "zod";
import { parse } from "../../utils/parse.js";
import { statsService } from "./stats.service.js";

// fine if the home page numbers are a minute old
const MINUTE_CACHE = "public, max-age=60, s-maxage=60";

const facesQuery = z.object({ limit: z.coerce.number().int().min(1).max(8).catch(5).default(5) });
const activityQuery = z.object({ limit: z.coerce.number().int().min(1).max(20).catch(8).default(8) });

export const statsController = {
  async public(_req: Request, res: Response) {
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.publicStats() });
  },
  async need(_req: Request, res: Response) {
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.need() });
  },
  async activity(req: Request, res: Response) {
    const { limit } = parse(activityQuery, req.query);
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.activity(limit) });
  },
  async faces(req: Request, res: Response) {
    const { limit } = parse(facesQuery, req.query);
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.faces(limit) });
  },
  async dashboard(_req: Request, res: Response) {
    res.json({ data: await statsService.dashboardStats() });
  },
};
