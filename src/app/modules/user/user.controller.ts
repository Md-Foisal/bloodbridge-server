import type { Request, Response } from "express";
import { currentUser } from "../../middlewares/auth.js";
import type { Me, UserDoc } from "./user.interface.js";
import { userService } from "./user.service.js";
import { toPublicUser } from "./user.utils.js";

const toMe = async (doc: UserDoc): Promise<Me> => ({
  ...toPublicUser(doc),
  phone: doc.phone ?? null,
  ...(await userService.counts(doc)),
  memberSince: doc.createdAt ?? null,
});

export const userController = {
  async me(req: Request, res: Response) {
    res.json({ data: await toMe(currentUser(req).doc) });
  },
  async donations(req: Request, res: Response) {
    res.json({ data: await userService.donations(currentUser(req).doc) });
  },
  async updateMe(req: Request, res: Response) {
    const updated = await userService.updateMe(currentUser(req).doc, req.body);
    res.json({ data: await toMe(updated), message: "Profile updated" });
  },
};
