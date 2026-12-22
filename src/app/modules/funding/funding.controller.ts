import type { Request, Response } from "express";
import { config } from "../../config/index.js";
import { currentUser } from "../../middlewares/auth.js";
import { pageQuerySchema } from "../../utils/pagination.js";
import { parse } from "../../utils/parse.js";
import { fundingService } from "./funding.service.js";
import { sslCallbackSchema } from "./funding.validation.js";

// where sslcommerz should post back to. SERVER_URL wins, otherwise the host this request came to
const callbackBase = (req: Request) => `${config.serverUrl || `${req.protocol}://${req.get("host")}`}/api/fundings/ssl`;

// after the payment page the browser lands on the api, send it back to the site
const backToSite = (res: Response, payment: "success" | "failed" | "cancelled", tranId?: string) => {
  const url = new URL(`${config.clientUrl}/funding`);
  url.searchParams.set("payment", payment);
  if (tranId) url.searchParams.set("tran", tranId);
  res.redirect(303, url.toString());
};

const callback = (req: Request) => sslCallbackSchema.catch({}).parse({ ...req.query, ...req.body });

export const fundingController = {
  async list(req: Request, res: Response) {
    res.json(await fundingService.list(parse(pageQuerySchema, req.query)));
  },
  async checkout(req: Request, res: Response) {
    const data = await fundingService.checkout(currentUser(req), req.body.amount, callbackBase(req));
    res.status(201).json({ ...data, data });
  },
  async success(req: Request, res: Response) {
    const { tran_id, val_id } = callback(req);
    const status = await fundingService.confirm(tran_id, val_id);
    backToSite(res, status === "paid" ? "success" : "failed", tran_id);
  },
  async fail(req: Request, res: Response) {
    const { tran_id } = callback(req);
    await fundingService.close(tran_id, "failed");
    backToSite(res, "failed", tran_id);
  },
  async cancel(req: Request, res: Response) {
    const { tran_id } = callback(req);
    await fundingService.close(tran_id, "cancelled");
    backToSite(res, "cancelled", tran_id);
  },
  // server to server message from sslcommerz, no browser involved
  async ipn(req: Request, res: Response) {
    const { tran_id, val_id } = callback(req);
    const status = await fundingService.confirm(tran_id, val_id);
    res.json({ received: true, status });
  },
};
