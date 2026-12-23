import type { ObjectId } from "mongodb";

export const CONTACT_TOPICS = ["donating", "request", "site", "other"] as const;
export const CONTACT_STATUSES = ["new", "handled"] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export interface ContactMessageDoc {
  _id?: ObjectId;
  name: string;
  email: string;
  message: string;
  // older messages have neither: they count as "other" and "new"
  topic?: ContactTopic;
  status?: ContactStatus;
  handledAt?: Date | null;
  handledBy?: string | null; // admin user id
  createdAt: Date;
}
