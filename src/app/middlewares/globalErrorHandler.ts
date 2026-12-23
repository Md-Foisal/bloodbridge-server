import type { NextFunction, Request, Response } from "express";
import { MongoServerError } from "mongodb";
import { ZodError } from "zod";
import { AppError } from "../utils/AppError.js";

// every error ends here, the client always gets { success: false, message, code?, errors? }
export function globalErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ success: false, message: err.message, code: err.code });
  }
  if (err instanceof ZodError) {
    const errors = err.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
    return res.status(400).json({
      success: false,
      // the first field message on its own reads best in a toast
      message: errors[0]?.message ?? "Please check the form and try again",
      code: "VALIDATION_ERROR",
      errors,
    });
  }
  // broken json in the body
  if (err instanceof SyntaxError && "body" in err) {
    return res.status(400).json({ success: false, message: "Request body is not valid JSON", code: "BAD_JSON" });
  }
  if (err && typeof err === "object" && "type" in err && err.type === "entity.too.large") {
    return res.status(413).json({ success: false, message: "Request body is too large", code: "TOO_LARGE" });
  }
  if (err instanceof MongoServerError && err.code === 11000) {
    return res.status(409).json({ success: false, message: "This record already exists", code: "DUPLICATE" });
  }

  console.error(err);
  res.status(500).json({ success: false, message: "Something went wrong on the server", code: "SERVER_ERROR" });
}
