import type { Request, Response } from "express";
import { currentUser } from "../../middlewares/auth.js";
import { toObjectId } from "../../utils/objectId.js";
import { parse } from "../../utils/parse.js";
import { requestService } from "./request.service.js";
import { allQuerySchema, forMeQuerySchema, mineQuerySchema, pendingQuerySchema } from "./request.validation.js";

const idOf = (req: Request) => toObjectId(req.params.id, "request id");

export const requestController = {
  async create(req: Request, res: Response) {
    const data = await requestService.create(currentUser(req), req.body);
    res.status(201).json({ data, message: "Donation request created" });
  },
  async mine(req: Request, res: Response) {
    res.json(await requestService.mine(currentUser(req), parse(mineQuerySchema, req.query)));
  },
  async recent(req: Request, res: Response) {
    res.json({ data: await requestService.recent(currentUser(req)) });
  },
  async forMe(req: Request, res: Response) {
    res.json(await requestService.forMe(currentUser(req), parse(forMeQuerySchema, req.query).limit));
  },
  async report(req: Request, res: Response) {
    const data = await requestService.report(currentUser(req), idOf(req), req.body.reason, req.body.note);
    res.status(201).json({ data, message: "Thanks, an admin will take a look" });
  },
  async pending(req: Request, res: Response) {
    res.json(await requestService.pending(parse(pendingQuerySchema, req.query)));
  },
  async all(req: Request, res: Response) {
    res.json(await requestService.all(parse(allQuerySchema, req.query)));
  },
  async details(req: Request, res: Response) {
    res.json({ data: await requestService.details(currentUser(req), idOf(req)) });
  },
  async update(req: Request, res: Response) {
    const data = await requestService.update(currentUser(req), idOf(req), req.body);
    res.json({ data, message: "Donation request updated" });
  },
  async remove(req: Request, res: Response) {
    await requestService.remove(currentUser(req), idOf(req));
    res.json({ data: null, message: "Donation request deleted" });
  },
  async changeStatus(req: Request, res: Response) {
    const data = await requestService.changeStatus(currentUser(req), idOf(req), req.body.status, req.body.note);
    res.json({ data, message: `Status changed to ${data.status}` });
  },
  async donate(req: Request, res: Response) {
    const data = await requestService.donate(currentUser(req), idOf(req));
    res.json({ data, message: "Thank you! The requester can now see you are coming" });
  },
  async withdraw(req: Request, res: Response) {
    const data = await requestService.withdraw(currentUser(req), idOf(req), req.body.reason);
    res.json({ data, message: "Thanks for letting them know" });
  },
  async confirm(req: Request, res: Response) {
    const data = await requestService.confirm(currentUser(req), idOf(req), req.body.note);
    res.json({ data, message: "Thank you sent" });
  },
  async card(req: Request, res: Response) {
    res.set("Cache-Control", "public, max-age=60, s-maxage=60").json({ data: await requestService.card(idOf(req)) });
  },
  async certificate(req: Request, res: Response) {
    res.json({ data: await requestService.certificate(currentUser(req), idOf(req)) });
  },
};
