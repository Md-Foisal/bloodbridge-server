import { randomBytes } from "node:crypto";
import { fundingsCol } from "../../config/collections.js";
import type { AuthUser } from "../../middlewares/auth.js";
import { AppError } from "../../utils/AppError.js";
import { dhakaDate, dhakaDayStart } from "../../utils/dates.js";
import { paged, skipFor, type PageQuery } from "../../utils/pagination.js";
import type { FundingDoc, FundingStatus } from "./funding.interface.js";
import { initSession, sslConfigured, validatePayment } from "./sslcommerz.js";

// only successful payments are shown on the funding page and counted in totals
async function list(query: PageQuery) {
  const col = await fundingsCol();
  const filter = { status: "paid" as const };
  // the 1st of this month in dhaka, for the monthly goal bar
  const monthStart = dhakaDayStart(`${dhakaDate().slice(0, 7)}-01`);
  const [docs, total, sum] = await Promise.all([
    col.find(filter).sort({ paidAt: -1, createdAt: -1 }).skip(skipFor(query)).limit(query.limit).toArray(),
    col.countDocuments(filter),
    col
      .aggregate<{ total: number; month: number }>([
        { $match: filter },
        {
          $group: {
            _id: null,
            total: { $sum: "$amount" },
            month: { $sum: { $cond: [{ $gte: [{ $ifNull: ["$paidAt", "$createdAt"] }, monthStart] }, "$amount", 0] } },
          },
        },
      ])
      .toArray(),
  ]);
  // the list is public to every logged in user, so the email stays out of it
  const data = docs.map(({ email: _email, valId: _valId, ...rest }) => rest);
  return paged(data, total, query, { totalAmount: sum[0]?.total ?? 0, monthAmount: sum[0]?.month ?? 0 });
}

async function checkout(user: AuthUser, amount: number, callbackBase: string) {
  if (!sslConfigured()) {
    throw new AppError(503, "Online payment is not set up yet, please try again later", "PAYMENT_NOT_CONFIGURED");
  }
  const tranId = `FUND-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`;
  const col = await fundingsCol();
  await col.insertOne({
    userId: user._id,
    name: user.name,
    email: user.email,
    amount,
    currency: "BDT",
    tranId,
    status: "pending",
    createdAt: new Date(),
  });

  try {
    const url = await initSession({ tranId, amount, name: user.name, email: user.email, city: user.doc.district ?? "Dhaka", callbackBase });
    return { url, tranId };
  } catch (err) {
    await col.updateOne({ tranId }, { $set: { status: "failed", failReason: "gateway init failed" } });
    throw err;
  }
}

/**
 * success callback and ipn both end here.
 * the payment counts only if sslcommerz's validator says VALID for this val_id,
 * and the transaction id, amount and currency match what we saved at checkout.
 */
async function confirm(tranId: string | undefined, valId: string | undefined): Promise<FundingStatus> {
  if (!tranId) return "failed";
  const col = await fundingsCol();
  const funding = await col.findOne({ tranId });
  if (!funding) return "failed";
  if (funding.status === "paid") return "paid"; // success page and ipn can both arrive
  if (!valId) return "failed";

  const check = await validatePayment(valId);
  const valid =
    !!check &&
    (check.status === "VALID" || check.status === "VALIDATED") &&
    check.tran_id === tranId &&
    check.currency === "BDT" &&
    Math.abs(Number(check.amount) - funding.amount) < 0.01;

  if (!valid) {
    await col.updateOne({ tranId, status: "pending" }, { $set: { status: "failed", failReason: `validation: ${check?.status ?? "no answer"}` } });
    return "failed";
  }

  await col.updateOne(
    { tranId, status: { $ne: "paid" } },
    { $set: { status: "paid", valId, cardType: check.card_type, paidAt: new Date() }, $unset: { failReason: "" } },
  );
  return "paid";
}

// fail / cancel callbacks: only a pending payment can move
async function close(tranId: string | undefined, status: "failed" | "cancelled") {
  if (!tranId) return;
  await (await fundingsCol()).updateOne({ tranId, status: "pending" }, { $set: { status } });
}

export const fundingService = { list, checkout, confirm, close };
export type { FundingDoc };
