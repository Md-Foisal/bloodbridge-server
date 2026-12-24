import type { ObjectId } from "mongodb";

export const NOTIFICATION_TYPES = [
  "donation_offer",
  "request_done",
  "request_canceled",
  "donor_withdrew",
  "donor_released",
  "request_changed",
  "thank_you",
  "role_changed",
  "account_blocked",
  "account_unblocked",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface NotificationDoc {
  _id?: ObjectId;
  userId: ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  link: string; // a path on the site
  read: boolean;
  createdAt: Date;
}
