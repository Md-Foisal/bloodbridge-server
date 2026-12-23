import type { Request, Response } from "express";
import { z } from "zod";
import { currentUser } from "../../middlewares/auth.js";
import { parse } from "../../utils/parse.js";
import { bloodGroupQuery } from "../../utils/zod.js";
import { statsService } from "./stats.service.js";
import { requestService } from "../request/request.service.js";
import { BAND_RANGES } from "./stats.interface.js";

// fine if the home page numbers are a minute old
const MINUTE_CACHE = "public, max-age=60, s-maxage=60";

const facesQuery = z.object({ limit: z.coerce.number().int().min(1).max(8).catch(5).default(5) });
const coverageQuery = z.object({ bloodGroup: bloodGroupQuery });
const bandQuery = z.object({ range: z.enum(BAND_RANGES).catch("6m").default("6m") });
const helpedQuery = z.object({ hours: z.coerce.number().int().catch(48).default(48).transform((h) => Math.min(168, Math.max(1, h))) });
const activityQuery = z.object({ limit: z.coerce.number().int().min(1).max(20).catch(8).default(8) });

export const statsController = {
  async public(_req: Request, res: Response) {
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.publicStats() });
  },
  async helped(req: Request, res: Response) {
    const { hours } = parse(helpedQuery, req.query);
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.helped(hours) });
  },
  // the hero map's green: just the district ids from the same rule as /helped
  async matched(req: Request, res: Response) {
    const { hours } = parse(helpedQuery, req.query);
    const rows = await statsService.helped(hours);
    res.set("Cache-Control", MINUTE_CACHE).json({ data: { districtIds: rows.map((r) => r.districtId), hours, updatedAt: new Date() } });
  },
  async flow(_req: Request, res: Response) {
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.flow() });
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
  async coverage(req: Request, res: Response) {
    const { bloodGroup } = parse(coverageQuery, req.query);
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.coverage(bloodGroup) });
  },
  async band(req: Request, res: Response) {
    const { range } = parse(bandQuery, req.query);
    res.set("Cache-Control", MINUTE_CACHE).json({ data: await statsService.band(range) });
  },
  // personal, so never cached by a shared cache
  async volunteer(req: Request, res: Response) {
    res.set("Cache-Control", "private, no-store").json({ data: await requestService.volunteerOverview(currentUser(req)) });
  },
  async dashboard(_req: Request, res: Response) {
    res.json({ data: await statsService.dashboardStats() });
  },
};
