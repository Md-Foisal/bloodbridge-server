import { Router } from "express";
import { donorController } from "./donor.controller.js";

const router = Router();

router.get("/search", donorController.search);

export const DonorRoutes = router;
