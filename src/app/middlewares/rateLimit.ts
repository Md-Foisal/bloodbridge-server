import { rateLimit, type Options } from "express-rate-limit";

const MINUTE = 60 * 1000;

// counters live in memory. on vercel each warm instance keeps its own,
// so this slows a script down, it is not an exact global cap
const limiter = (options: Partial<Options>) =>
  rateLimit({
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ success: false, message: "Too many requests, please wait a moment and try again", code: "RATE_LIMIT" });
    },
    ...options,
  });

export const apiLimit = limiter({ windowMs: MINUTE, limit: 300 });
// every message costs a gemini call
export const chatLimit = limiter({ windowMs: MINUTE, limit: 12 });
export const contactLimit = limiter({ windowMs: 10 * MINUTE, limit: 5 });
export const reportLimit = limiter({ windowMs: 10 * MINUTE, limit: 5 });
export const storyLimit = limiter({ windowMs: 10 * MINUTE, limit: 10 });
// every call opens a new payment session
export const checkoutLimit = limiter({ windowMs: 10 * MINUTE, limit: 10 });
