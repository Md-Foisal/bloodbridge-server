import { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { statsController } from "./stats.controller.js";

const router = Router();

router.get("/public", statsController.public);
router.get("/dashboard", auth("admin", "volunteer"), statsController.dashboard);

export const StatsRoutes = router;
