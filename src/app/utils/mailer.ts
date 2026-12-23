import { waitUntil } from "@vercel/functions";
import { config } from "../config/index.js";

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

// sends through resend in one call. no key = nothing is sent (local dev, tests, before setup)
export async function sendEmails(emails: Email[]): Promise<number> {
  if (!emails.length) return 0;
  if (!config.resend.apiKey) {
    console.log(`email skipped (no RESEND_API_KEY): ${emails.length} message(s)`);
    return 0;
  }
  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.resend.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(emails.map((e) => ({ from: config.resend.from, ...e }))),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`resend answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return emails.length;
}

// runs after the response is sent, so a slow or broken mail service never holds up the user.
// on vercel waitUntil keeps the function alive until it is done
export function inBackground(label: string, job: () => Promise<unknown>) {
  const run = job().catch((error) => console.error(`${label} failed:`, error instanceof Error ? error.message : error));
  waitUntil(run);
  return run;
}

// keeps names and hospital text from breaking the html
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
