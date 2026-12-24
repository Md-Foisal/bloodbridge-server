import type { ObjectId } from "mongodb";
import type { BloodGroup, RequestStatus, Urgency, WithdrawReason } from "../../utils/constants.js";

export interface RequestDonor {
  id: string;
  name: string;
  email: string;
  at?: Date; // when they confirmed
}

// a donor who said "I can't make it"
export interface Withdrawal {
  donorId: string;
  name: string;
  reason: WithdrawReason;
  at: Date;
}

export interface StatusChange {
  status: RequestStatus;
  at: Date;
  by: string; // user id
}

export interface DonationRequestDoc {
  _id?: ObjectId;
  requesterId: ObjectId;
  requesterName: string;
  requesterEmail: string;
  recipientName: string;
  recipientDistrictId: string;
  recipientDistrict: string;
  recipientUpazilaId: string;
  recipientUpazila: string;
  hospitalName: string;
  fullAddress: string;
  bloodGroup: BloodGroup;
  donationDate: string; // yyyy-mm-dd
  donationTime: string; // HH:mm
  requestMessage: string;
  urgency?: Urgency; // old requests have none, they count as normal
  status: RequestStatus;
  unitsNeeded?: number; // bags of blood, missing = 1
  donor?: RequestDonor; // the first donor, as the brief asks
  donors?: RequestDonor[]; // everyone who confirmed (old requests only have donor)
  withdrawals?: Withdrawal[];
  // the requester said the donation really happened, with an optional thank-you
  confirmedByRequester?: boolean;
  confirmedAt?: Date;
  thankYouNote?: string;
  // when each step was reached, for the progress line (old requests have none)
  doneAt?: Date;
  thankedAt?: Date;
  canceledAt?: Date;
  statusHistory: StatusChange[];
  seed?: boolean; // demo data from npm run seed
  createdAt: Date;
  updatedAt: Date;
}

// a finished donation kept for the donor after the request was deleted or reopened
export interface ArchivedRequestDoc extends Omit<DonationRequestDoc, "_id"> {
  _id?: ObjectId;
  requestId: ObjectId;
  archivedReason: "deleted" | "reopened";
  archivedBy: string; // user id
  deletedAt?: Date; // set when the request itself was deleted
  archivedAt: Date;
}
