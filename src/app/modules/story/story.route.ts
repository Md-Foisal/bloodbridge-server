import { Router } from "express";
import { auth } from "../../middlewares/auth.js";
import { storyLimit } from "../../middlewares/rateLimit.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { storyController } from "./story.controller.js";
import { storySchema, storyStatusSchema } from "./story.validation.js";

const router = Router();

router.get("/", storyController.published);
// the fixed paths go before "/:id"
router.get("/me", auth(), storyController.mine);
router.post("/", auth(), storyLimit, validateRequest(storySchema), storyController.submit);
router.get("/admin", auth("admin"), storyController.adminList);
router.patch("/:id", auth("admin"), validateRequest(storyStatusSchema), storyController.setStatus);
router.delete("/:id", auth("admin"), storyController.remove);

export const StoryRoutes = router;
