import { Router } from "express";
import { chatLimit } from "../../middlewares/rateLimit.js";
import { validateRequest } from "../../middlewares/validateRequest.js";
import { chatController } from "./chat.controller.js";
import { chatSchema } from "./chat.validation.js";

const router = Router();

router.post("/", chatLimit, validateRequest(chatSchema), chatController.chat);

export const ChatRoutes = router;
