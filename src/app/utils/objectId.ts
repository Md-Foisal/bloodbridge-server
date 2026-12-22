import { ObjectId } from "mongodb";
import { AppError } from "./AppError.js";

export function toObjectId(id: unknown, what = "id"): ObjectId {
  if (typeof id !== "string" || !ObjectId.isValid(id) || id.length !== 24) {
    throw new AppError(400, `Invalid ${what}`, "INVALID_ID");
  }
  return new ObjectId(id);
}
