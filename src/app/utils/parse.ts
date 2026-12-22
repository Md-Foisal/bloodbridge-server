import type { z } from "zod";

// small wrapper so controllers can validate req.query / req.params the same way
// validateRequest does for the body. a ZodError ends up in the global error handler
export const parse = <T extends z.ZodType>(schema: T, data: unknown): z.infer<T> => schema.parse(data);
