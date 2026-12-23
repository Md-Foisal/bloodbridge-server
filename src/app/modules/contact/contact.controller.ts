import type { Request, Response } from "express";
import { currentUser } from "../../middlewares/auth.js";
import { toObjectId } from "../../utils/objectId.js";
import { parse } from "../../utils/parse.js";
import { contactService } from "./contact.service.js";
import { contactListQuery } from "./contact.validation.js";

export const contactController = {
  async create(req: Request, res: Response) {
    const data = await contactService.create(req.body);
    res.status(201).json({ data, message: "Thanks for writing to us, we will get back to you soon" });
  },
  async list(req: Request, res: Response) {
    res.json(await contactService.list(parse(contactListQuery, req.query)));
  },
  async count(_req: Request, res: Response) {
    res.json({ data: await contactService.countNew() });
  },
  async setStatus(req: Request, res: Response) {
    const data = await contactService.setStatus(currentUser(req), toObjectId(req.params.id, "message id"), req.body.status);
    res.json({ data, message: data.status === "handled" ? "Marked as handled" : "Marked as new" });
  },
};
