import { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { userController } from "./user.controller.js";
import { updateMeSchema } from "./user.validation.js";

const router = Router();

router.get("/me", auth(), userController.me);
router.get("/me/donations", auth(), userController.donations);
router.patch("/me", auth(), validateRequest(updateMeSchema), userController.updateMe);

export const UserRoutes = router;
