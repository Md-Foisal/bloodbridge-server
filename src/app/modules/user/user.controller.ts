import type { Request, Response } from "express";
import { currentUser } from "../../middlewares/auth.js";
import { userService } from "./user.service.js";
import { toPublicUser } from "./user.utils.js";

export const userController = {
  me(req: Request, res: Response) {
    res.json({ data: toPublicUser(currentUser(req).doc) });
  },
  async updateMe(req: Request, res: Response) {
    const updated = await userService.updateMe(currentUser(req).doc, req.body);
    res.json({ data: toPublicUser(updated), message: "Profile updated" });
  },
};
