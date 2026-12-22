import type { Request, Response } from "express";
import { parse } from "../../utils/parse.js";
import { donorService } from "./donor.service.js";
import { donorSearchSchema } from "./donor.validation.js";

export const donorController = {
  async search(req: Request, res: Response) {
    res.json({ data: await donorService.search(parse(donorSearchSchema, req.query)) });
  },
};
