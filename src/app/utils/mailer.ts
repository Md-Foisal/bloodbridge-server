import { waitUntil } from "@vercel/functions";
import nodemailer from "nodemailer";
import { config } from "../config/index.js";

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

// gmail smtp over ssl, one connection for the whole batch. tests swap send() for a fake
export const mailTransport = {
  async send(emails: Array<Email & { from: string }>) {
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      pool: true,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
      connectionTimeout: 10000,
    });
    try {
      for (const email of emails) await transporter.sendMail(email);
    } finally {
      transporter.close();
    }
  },
};

// sends the batch from the site's gmail. no SMTP_USER/SMTP_PASS = nothing is sent (local dev, tests, before setup)
export async function sendEmails(emails: Email[]): Promise<number> {
  if (!emails.length) return 0;
  if (!config.smtp.user || !config.smtp.pass) {
    console.log(`email skipped (no SMTP_USER/SMTP_PASS): ${emails.length} message(s)`);
    return 0;
  }
  const from = `"${config.siteName}" <${config.smtp.user}>`;
  await mailTransport.send(emails.map((e) => ({ from, ...e })));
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
