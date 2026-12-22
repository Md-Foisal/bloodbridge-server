import type { Request, Response } from "express";
import { statsService } from "./stats.service.js";

export const statsController = {
  async public(_req: Request, res: Response) {
    // fine if the home page numbers are a minute old
    res.set("Cache-Control", "public, max-age=60, s-maxage=60").json({ data: await statsService.publicStats() });
  },
  async dashboard(_req: Request, res: Response) {
    res.json({ data: await statsService.dashboardStats() });
  },
};
