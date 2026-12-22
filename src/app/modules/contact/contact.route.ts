import { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { contactLimit } from "../../middlewares/rateLimit.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { contactController } from "./contact.controller.js";
import { contactSchema } from "./contact.validation.js";

const router = Router();

router.post("/", contactLimit, validateRequest(contactSchema), contactController.create);
router.get("/", auth("admin"), contactController.list);

export const ContactRoutes = router;
