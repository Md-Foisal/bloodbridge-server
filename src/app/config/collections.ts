import type { Collection } from "mongodb";
import type { ContactMessageDoc } from "../modules/contact/contact.interface.js";
import type { NotificationDoc } from "../modules/notification/notification.interface.js";
import type { FundingDoc } from "../modules/funding/funding.interface.js";
import type { ArchivedRequestDoc, DonationRequestDoc } from "../modules/request/request.interface.js";
import type { StoryDoc } from "../modules/story/story.interface.js";
import type { UserDoc } from "../modules/user/user.interface.js";
import { getDb } from "./db.js";

// "user" is the collection better auth writes to from the next.js app
export const usersCol = async (): Promise<Collection<UserDoc>> => (await getDb()).collection<UserDoc>("user");
export const requestsCol = async (): Promise<Collection<DonationRequestDoc>> =>
  (await getDb()).collection<DonationRequestDoc>("donationRequests");
// copies of finished donations that left the main list (deleted, or moved out of done by staff):
// only the donor's history, badges and certificate read them
export const requestArchiveCol = async (): Promise<Collection<ArchivedRequestDoc>> =>
  (await getDb()).collection<ArchivedRequestDoc>("requestArchive");
export const fundingsCol = async (): Promise<Collection<FundingDoc>> => (await getDb()).collection<FundingDoc>("fundings");
export const contactCol = async (): Promise<Collection<ContactMessageDoc>> =>
  (await getDb()).collection<ContactMessageDoc>("contactMessages");
export const storiesCol = async (): Promise<Collection<StoryDoc>> => (await getDb()).collection<StoryDoc>("stories");
export const notificationsCol = async (): Promise<Collection<NotificationDoc>> =>
  (await getDb()).collection<NotificationDoc>("notifications");
