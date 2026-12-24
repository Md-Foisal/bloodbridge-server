import { Router, type Request, type Response } from "express";
import { config } from "../../config/index.js";
import { AppError } from "../../utils/AppError.js";
import { cronService } from "./cron.service.js";

const router = Router();

// vercel cron calls this with "Authorization: Bearer <CRON_SECRET>", nobody else can
function assertCron(req: Request) {
  if (!config.cronSecret) throw new AppError(503, "The daily job is not set up", "CRON_OFF");
  if (req.get("authorization") !== `Bearer ${config.cronSecret}`) throw new AppError(401, "Not allowed", "UNAUTHORIZED");
}

router.get("/donate-again", async (req: Request, res: Response) => {
  assertCron(req);
  res.set("Cache-Control", "no-store").json({ data: await cronService.donateAgain() });
});

export const CronRoutes = router;
