import cors from "cors";
import express, { type Request, type Response } from "express";
import { config } from "./app/config/index.js";
import { globalErrorHandler } from "./app/middlewares/globalErrorHandler.js";
import { notFound } from "./app/middlewares/notFound.js";
import { apiLimit } from "./app/middlewares/rateLimit.js";
import { securityHeaders } from "./app/middlewares/securityHeaders.js";
import router from "./app/routes/index.js";

const app = express();

// vercel sits in front, the visitor ip is in x-forwarded-for
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(securityHeaders);
// only our own site may call the api from a browser
app.use(
  cors({
    origin: (origin, done) => done(null, !origin || origin === config.clientUrl),
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 600,
  }),
);
app.use(express.json({ limit: "100kb" }));

app.get("/", (_req: Request, res: Response) => {
  res.json({ name: `${config.siteName} API`, status: "running", docs: "see README" });
});
app.get("/api/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});

app.use("/api", apiLimit, router);

app.use(notFound);
app.use(globalErrorHandler);

export default app;
