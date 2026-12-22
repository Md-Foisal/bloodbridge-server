import express, { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { checkoutLimit } from "../../middlewares/rateLimit.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { fundingController } from "./funding.controller.js";
import { checkoutSchema } from "./funding.validation.js";

const router = Router();

router.get("/", auth(), fundingController.list);
router.post("/checkout", checkoutLimit, auth(), validateRequest(checkoutSchema), fundingController.checkout);

// sslcommerz posts html forms here, not json
const form = express.urlencoded({ extended: false, limit: "100kb" });
router.post("/ssl/success", form, fundingController.success);
router.post("/ssl/fail", form, fundingController.fail);
router.post("/ssl/cancel", form, fundingController.cancel);
router.post("/ssl/ipn", form, fundingController.ipn);

export const FundingRoutes = router;
