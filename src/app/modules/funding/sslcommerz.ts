import { config } from "../../config/index.js";
import { AppError } from "../../utils/AppError.js";
import type { SslValidation } from "./funding.interface.js";

// small fetch wrapper around the two sslcommerz apis we need,
// so there is no extra sdk and the tests can stub fetch

export const sslConfigured = () => Boolean(config.ssl.storeId && config.ssl.storePassword);

export interface InitSessionInput {
  tranId: string;
  amount: number;
  name: string;
  email: string;
  city: string;
  callbackBase: string; // .../api/fundings/ssl
}

export async function initSession(input: InitSessionInput): Promise<string> {
  const form = new URLSearchParams({
    store_id: config.ssl.storeId,
    store_passwd: config.ssl.storePassword,
    total_amount: input.amount.toFixed(2),
    currency: "BDT",
    tran_id: input.tranId,
    success_url: `${input.callbackBase}/success`,
    fail_url: `${input.callbackBase}/fail`,
    cancel_url: `${input.callbackBase}/cancel`,
    ipn_url: `${input.callbackBase}/ipn`,
    product_name: `Donation to ${config.siteName}`,
    product_category: "Donation",
    product_profile: "non-physical-goods",
    shipping_method: "NO",
    num_of_item: "1",
    cus_name: input.name,
    cus_email: input.email,
    cus_add1: input.city,
    cus_city: input.city,
    cus_country: "Bangladesh",
    // we don't collect phone numbers, sslcommerz still wants the field
    cus_phone: "01700000000",
    value_a: input.tranId,
  });

  const res = await fetch(`${config.ssl.baseUrl}/gwprocess/v4/api.php`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as { status?: string; GatewayPageURL?: string; failedreason?: string } | null;

  if (!body || body.status !== "SUCCESS" || !body.GatewayPageURL) {
    // the gateway's own reason is for us, not for the person paying
    if (body?.failedreason) console.error("sslcommerz refused the session:", body.failedreason);
    throw new AppError(502, "The payment could not be started. Please try again.", "PAYMENT_INIT_FAILED");
  }
  return body.GatewayPageURL;
}

// never trust the callback form alone, ask sslcommerz what really happened with this val_id
export async function validatePayment(valId: string): Promise<SslValidation | null> {
  const url = new URL(`${config.ssl.baseUrl}/validator/api/validationserverAPI.php`);
  url.search = new URLSearchParams({
    val_id: valId,
    store_id: config.ssl.storeId,
    store_passwd: config.ssl.storePassword,
    v: "1",
    format: "json",
  }).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json().catch(() => null)) as SslValidation | null;
}
