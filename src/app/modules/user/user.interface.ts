import type { ObjectId } from "mongodb";
import type { BloodGroup, Role, UserStatus } from "../../utils/constants.js";

// the shape better auth keeps in the "user" collection (core fields + our additionalFields)
export interface UserDoc {
  _id: ObjectId;
  name: string;
  email: string;
  emailVerified?: boolean;
  image?: string | null;
  role?: Role;
  status?: UserStatus;
  bloodGroup?: BloodGroup;
  districtId?: string;
  district?: string;
  upazilaId?: string;
  upazila?: string;
  lastDonatedAt?: string | null; // yyyy-mm-dd
  createdAt?: Date;
  updatedAt?: Date;
}

// what the api sends back as "me" and in the admin user list
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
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
  createdAt: Date | null;
}

export interface Me extends PublicUser {
  donationsCount: number;
}
