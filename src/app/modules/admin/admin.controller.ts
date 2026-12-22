import type { Request, Response } from "express";
import { currentUser } from "../../middlewares/auth.js";
import { toObjectId } from "../../utils/objectId.js";
import { parse } from "../../utils/parse.js";
import { adminService } from "./admin.service.js";
import { userListQuerySchema } from "./admin.validation.js";

const idOf = (req: Request) => toObjectId(req.params.id, "user id");

export const adminController = {
  async users(req: Request, res: Response) {
    res.json(await adminService.listUsers(parse(userListQuerySchema, req.query)));
  },
  async setStatus(req: Request, res: Response) {
    const data = await adminService.setStatus(currentUser(req), idOf(req), req.body.status);
    res.json({ data, message: data.status === "blocked" ? `${data.name} is blocked` : `${data.name} is active again` });
  },
  async setRole(req: Request, res: Response) {
    const data = await adminService.setRole(currentUser(req), idOf(req), req.body.role);
    res.json({ data, message: `${data.name} is now ${data.role === "admin" ? "an" : "a"} ${data.role}` });
  },
};
