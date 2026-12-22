import { z } from "zod";
import { BLOOD_GROUPS } from "./constants.js";

// query strings come in as "" when a filter is cleared on the client, treat that as not set
const blankToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

export const optionalQuery = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema.optional());

// "+" turns into a space in a query string if the client forgets to encode it ("A " -> "A+")
export const bloodGroupQuery = z.preprocess(
  (value) => {
    const v = blankToUndefined(value);
    return typeof v === "string" ? v.trim().toUpperCase().replace(/^(A|B|AB|O)$/, "$1+") : v;
  },
  z.enum(BLOOD_GROUPS, { error: "Pick a valid blood group" }).optional(),
);

export const bloodGroupSchema = z.enum(BLOOD_GROUPS, { error: "Pick a valid blood group" });

// the geo ids are strings in the json ("1"), selects may send numbers
export const geoId = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().regex(/^\d+$/, "Invalid id"));

export const objectIdString = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
