import { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { reportLimit } from "../../middlewares/rateLimit.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { requestController } from "./request.controller.js";
import { confirmSchema, createRequestSchema, reportSchema, statusSchema, updateRequestSchema, withdrawSchema } from "./request.validation.js";

const router = Router();

// public: only pending requests
router.get("/pending", requestController.pending);

// the fixed paths go before "/:id" so they are not read as an id
router.get("/mine", auth(), requestController.mine);
router.get("/mine/recent", auth(), requestController.recent);
router.get("/for-me", auth(), requestController.forMe);
router.get("/", auth("admin", "volunteer"), requestController.all);
router.post("/", auth(), validateRequest(createRequestSchema), requestController.create);

router.get("/:id", auth(), requestController.details);
router.patch("/:id", auth(), validateRequest(updateRequestSchema), requestController.update);
router.delete("/:id", auth(), requestController.remove);
router.patch("/:id/status", auth(), validateRequest(statusSchema), requestController.changeStatus);
router.post("/:id/donate", auth(), requestController.donate);
router.post("/:id/withdraw", auth(), validateRequest(withdrawSchema), requestController.withdraw);
router.post("/:id/confirm", auth(), validateRequest(confirmSchema), requestController.confirm);
router.get("/:id/certificate", auth(), requestController.certificate);
router.post("/:id/report", auth(), reportLimit, validateRequest(reportSchema), requestController.report);
router.get("/:id/card", requestController.card);

export const RequestRoutes = router;
