import { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { statsController } from "./stats.controller.js";

const router = Router();

router.get("/public", statsController.public);
router.get("/need", statsController.need);
router.get("/activity", statsController.activity);
router.get("/faces", statsController.faces);
router.get("/coverage", statsController.coverage);
router.get("/band", statsController.band);
router.get("/flow", statsController.flow);
router.get("/helped", statsController.helped);
router.get("/matched", statsController.matched);
router.get("/dashboard", auth("admin", "volunteer"), statsController.dashboard);
router.get("/volunteer", auth("volunteer", "admin"), statsController.volunteer);

export const StatsRoutes = router;
