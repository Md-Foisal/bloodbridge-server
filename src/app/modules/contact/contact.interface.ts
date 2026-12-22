import type { ObjectId } from "mongodb";

export interface ContactMessageDoc {
  _id?: ObjectId;
  name: string;
  email: string;
  message: string;
  createdAt: Date;
}
