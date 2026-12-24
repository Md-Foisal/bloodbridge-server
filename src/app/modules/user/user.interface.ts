import type { ObjectId } from "mongodb";
import type { BloodGroup, Role, UserStatus } from "../../utils/constants.js";

// the shape better auth keeps in the "user" collection (core fields + our additionalFields)
export interface UserDoc {
  _id: ObjectId;
  name: string;
  email: string;
  emailVerified?: boolean;
  image?: string | null;
  coverImage?: string | null; // profile header photo, optional
  role?: Role;
  status?: UserStatus;
  bloodGroup?: BloodGroup;
  districtId?: string;
  district?: string;
  upazilaId?: string;
  upazila?: string;
  lastDonatedAt?: string | null; // yyyy-mm-dd
  available?: boolean; // missing = true
  emailNearby?: boolean; // emails about nearby requests, missing = true
  phone?: string | null; // only shown to the other side of a matched request
  createdAt?: Date;
  updatedAt?: Date;
}

// what the api sends back as "me" and in the admin user list
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
  coverImage: string | null;
  role: Role;
  status: UserStatus;
  bloodGroup: BloodGroup | null;
  districtId: string | null;
  district: string | null;
  upazilaId: string | null;
  upazila: string | null;
  lastDonatedAt: string | null;
  nextEligibleAt: string | null;
  eligible: boolean;
  available: boolean;
  emailNearby: boolean;
  // social sign-ups start without blood group and place, the client asks for them first
  profileComplete: boolean;
  createdAt: Date | null;
}

export interface Me extends PublicUser {
  phone: string | null;
  donationsCount: number;
  requestsCreated: number;
  memberSince: Date | null;
}

// one row of the profile timeline: a request this user donated to
export interface MyDonation {
  requestId: string;
  donationDate: string;
  donationTime: string;
  hospitalName: string;
  recipientDistrict: string;
  recipientUpazila: string;
  recipientName: string; // the donor may know who they gave to (the certificate shows it)
  recipientFirstName: string;
  bloodGroup: string;
  urgency: "critical" | "urgent" | "normal";
  status: "inprogress" | "done";
  unitsNeeded: number;
  confirmedByRequester: boolean;
  thankYouNote: string | null;
  archived: boolean;
  acceptedAt: Date | null;
  completedAt: Date | null;
  requestCreatedAt: Date;
}
