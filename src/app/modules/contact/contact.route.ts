import { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { contactLimit } from "../../middlewares/rateLimit.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { contactController } from "./contact.controller.js";
import { contactSchema, contactStatusSchema } from "./contact.validation.js";

const router = Router();

router.post("/", contactLimit, validateRequest(contactSchema), contactController.create);
router.get("/", auth("admin"), contactController.list);
// before "/:id" so "count" is not read as an id
router.get("/count", auth("admin"), contactController.count);
router.patch("/:id", auth("admin"), validateRequest(contactStatusSchema), contactController.setStatus);

export const ContactRoutes = router;
