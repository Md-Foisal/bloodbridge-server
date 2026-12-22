import type { NextFunction, Request, Response } from "express";
import type { z } from "zod";

// checks req.body against a zod schema and swaps in the cleaned value.
// unknown keys are dropped by zod, so nobody can sneak in role/status/requesterId
export const validateRequest =
  (schema: z.ZodType) =>
  (req: Request, _res: Response, next: NextFunction) => {
    req.body = schema.parse(req.body ?? {});
    next();
  };
