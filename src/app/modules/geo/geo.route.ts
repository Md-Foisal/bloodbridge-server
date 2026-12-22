import { Router } from "express";
import { geoController } from "./geo.controller.js";

const router = Router();

router.get("/districts", geoController.districts);
router.get("/upazilas", geoController.upazilas);

export const GeoRoutes = router;
