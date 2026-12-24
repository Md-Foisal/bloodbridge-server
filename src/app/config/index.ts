import dotenv from "dotenv";

dotenv.config({ quiet: true });

// read on every use (getters), so a missing key never crashes the app at import time.
// the route that needs it answers with a clear error instead
const env = (key: string) => process.env[key]?.trim() ?? "";
const noSlash = (url: string) => url.replace(/\/+$/, "");

export const config = {
  get siteName() {
    return env("SITE_NAME") || "BloodBridge";
  },
  get port() {
    return Number(env("PORT")) || 5000;
  },
  get isProduction() {
    return env("NODE_ENV") === "production";
  },
  get mongoUri() {
    return env("MONGODB_URI");
  },
  get dbName() {
    return env("DB_NAME") || "blood_donation";
  },
  get clientUrl() {
    return noSlash(env("CLIENT_URL") || "http://localhost:3000");
  },
  // empty means "work it out from the request host"
  get serverUrl() {
    return noSlash(env("SERVER_URL"));
  },
  ssl: {
    get storeId() {
      return env("SSLCOMMERZ_STORE_ID");
    },
    get storePassword() {
      return env("SSLCOMMERZ_STORE_PASSWORD");
    },
    get baseUrl() {
      return env("SSLCOMMERZ_IS_LIVE") === "true" ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com";
    },
  },
  // vercel cron sends it as a bearer token
  get cronSecret() {
    return env("CRON_SECRET");
  },
  // match emails through gmail smtp; without both they are skipped
  smtp: {
    get user() {
      return env("SMTP_USER");
    },
    get pass() {
      return env("SMTP_PASS");
    },
  },
  gemini: {
    get apiKey() {
      return env("GEMINI_API_KEY");
    },
    get model() {
      return env("GEMINI_MODEL") || "gemini-3.5-flash-lite";
    },
  },
};
