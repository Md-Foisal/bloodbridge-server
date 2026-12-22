import type { ObjectId } from "mongodb";
import type { BloodGroup, RequestStatus, Urgency } from "../../utils/constants.js";

export interface RequestDonor {
  id: string;
  name: string;
  email: string;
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
  donor?: RequestDonor;
  statusHistory: StatusChange[];
  createdAt: Date;
  updatedAt: Date;
}
