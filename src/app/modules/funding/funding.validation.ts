import { z } from "zod";

export const MIN_FUND = 10;
export const MAX_FUND = 100000;

export const checkoutSchema = z.object({
  amount: z.coerce
    .number({ error: "Amount must be a number" })
    .int("Amount must be a whole number of taka")
    .min(MIN_FUND, `The smallest amount is ${MIN_FUND} BDT`)
    .max(MAX_FUND, `The largest amount is ${MAX_FUND} BDT`),
});

// sslcommerz posts these as a form after the payment page
export const sslCallbackSchema = z.object({
  tran_id: z.string().trim().min(1).max(64).optional(),
  val_id: z.string().trim().min(1).max(128).optional(),
  status: z.string().optional(),
  error: z.string().optional(),
});
