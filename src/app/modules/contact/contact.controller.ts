import type { Request, Response } from "express";
import { pageQuerySchema } from "../../utils/pagination.js";
import { parse } from "../../utils/parse.js";
import { contactService } from "./contact.service.js";

export const contactController = {
  async create(req: Request, res: Response) {
    const data = await contactService.create(req.body);
    res.status(201).json({ data, message: "Thanks for writing to us, we will get back to you soon" });
  },
  async list(req: Request, res: Response) {
    res.json(await contactService.list(parse(pageQuerySchema, req.query)));
  },
};
