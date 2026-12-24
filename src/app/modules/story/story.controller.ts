import type { Request, Response } from "express";
import { currentUser } from "../../middlewares/auth.js";
import { toObjectId } from "../../utils/objectId.js";
import { parse } from "../../utils/parse.js";
import { storyService } from "./story.service.js";
import { storyAdminQuery } from "./story.validation.js";

const idOf = (req: Request) => toObjectId(req.params.id, "story id");

export const storyController = {
  async published(_req: Request, res: Response) {
    res.set("Cache-Control", "public, max-age=60, s-maxage=60").json({ data: await storyService.published() });
  },
  async mine(req: Request, res: Response) {
    res.json({ data: await storyService.mine(currentUser(req)) });
  },
  async submit(req: Request, res: Response) {
    const data = await storyService.submit(currentUser(req), req.body);
    res.status(201).json({ data, message: "Thanks for sharing. An admin will read it before it goes on the home page" });
  },
  async adminList(req: Request, res: Response) {
    res.json(await storyService.adminList(parse(storyAdminQuery, req.query)));
  },
  async setStatus(req: Request, res: Response) {
    const data = await storyService.setStatus(idOf(req), req.body.status);
    res.json({ data, message: `Story ${data.status}` });
  },
  async remove(req: Request, res: Response) {
    await storyService.remove(idOf(req));
    res.json({ data: null, message: "Story deleted" });
  },
};
