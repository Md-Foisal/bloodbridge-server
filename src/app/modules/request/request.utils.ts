import type { Filter } from "mongodb";
import type { DonationRequestDoc, RequestDonor } from "./request.interface.js";

// everyone who confirmed: old requests only saved the single donor
export const donorsOf = (doc: Pick<DonationRequestDoc, "donor" | "donors">): RequestDonor[] =>
  doc.donors?.length ? doc.donors : doc.donor ? [doc.donor] : [];

// requests where this user is a donor, old ones or new ones
export const asDonor = (userId: string): Filter<DonationRequestDoc> => ({ $or: [{ "donor.id": userId }, { "donors.id": userId }] });
