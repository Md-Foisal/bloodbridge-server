import { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { adminController } from "./admin.controller.js";
import { userRoleSchema, userStatusSchema } from "./admin.validation.js";

const router = Router();

router.use(auth("admin"));
router.get("/users", adminController.users);
router.patch("/users/:id/status", validateRequest(userStatusSchema), adminController.setStatus);
router.patch("/users/:id/role", validateRequest(userRoleSchema), adminController.setRole);

export const AdminRoutes = router;
