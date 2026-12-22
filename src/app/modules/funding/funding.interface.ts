import type { ObjectId } from "mongodb";

export const FUNDING_STATUSES = ["pending", "paid", "failed", "cancelled"] as const;
export type FundingStatus = (typeof FUNDING_STATUSES)[number];

export interface FundingDoc {
  _id?: ObjectId;
  userId: ObjectId;
  name: string;
  email: string;
  amount: number; // BDT
  currency: "BDT";
  tranId: string;
  status: FundingStatus;
  valId?: string;
  cardType?: string;
  failReason?: string;
  createdAt: Date;
  paidAt?: Date;
}

// the parts of sslcommerz's validator api answer we use
export interface SslValidation {
  status?: string; // VALID | VALIDATED | INVALID_TRANSACTION
  tran_id?: string;
  amount?: string;
  currency?: string;
  card_type?: string;
  val_id?: string;
}
