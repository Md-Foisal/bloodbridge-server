import type { Request, Response } from "express";
import { currentUser } from "../../middlewares/auth.js";
import { toObjectId } from "../../utils/objectId.js";
import { parse } from "../../utils/parse.js";
import { notificationService } from "./notification.service.js";
import { notificationQuerySchema } from "./notification.validation.js";

export const notificationController = {
  async mine(req: Request, res: Response) {
    const { limit } = parse(notificationQuerySchema, req.query);
    res.json(await notificationService.mine(currentUser(req)._id, limit));
  },
  async markRead(req: Request, res: Response) {
    res.json(await notificationService.markRead(currentUser(req)._id, toObjectId(req.params.id, "notification id")));
  },
  async markAllRead(req: Request, res: Response) {
    res.json(await notificationService.markAllRead(currentUser(req)._id));
  },
};
