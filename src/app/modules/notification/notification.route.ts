import { Router } from "express";
import { authEvenBlocked } from "../../middlewares/auth.js";
import { notificationController } from "./notification.controller.js";

const router = Router();

router.use(authEvenBlocked());
router.get("/", notificationController.mine);
// before "/:id/read" so "read-all" is not taken as an id
router.patch("/read-all", notificationController.markAllRead);
router.patch("/:id/read", notificationController.markRead);

export const NotificationRoutes = router;
