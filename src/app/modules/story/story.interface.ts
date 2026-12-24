import type { ObjectId } from "mongodb";

export const STORY_ROLES = ["donor", "family", "volunteer"] as const;
export const STORY_STATUSES = ["pending", "published", "hidden"] as const;
export type StoryRole = (typeof STORY_ROLES)[number];
export type StoryStatus = (typeof STORY_STATUSES)[number];

// one story per user, shown on the home page once an admin publishes it
export interface StoryDoc {
  _id?: ObjectId;
  userId: ObjectId;
  role: StoryRole;
  quote: string;
  requestId?: ObjectId; // family stories: the finished request it is about
  status: StoryStatus;
  publishedAt?: Date | null;
  seed?: boolean;
  createdAt: Date;
  updatedAt: Date;
}
