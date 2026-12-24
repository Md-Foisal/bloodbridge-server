import type { ObjectId } from "mongodb";

import type { ReportReason } from "../../utils/constants.js";

// "report" is not on the public form: it only comes from a logged-in user's report button
export const CONTACT_TOPICS = ["donating", "request", "site", "other", "report"] as const;
export const PUBLIC_TOPICS = ["donating", "request", "site", "other"] as const;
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
  // only on reports
  requestId?: ObjectId;
  reporterId?: string;
  reason?: ReportReason;
  createdAt: Date;
}
