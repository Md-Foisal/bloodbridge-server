import type { Filter } from "mongodb";
import { BLOOD_GROUPS } from "../../utils/constants.js";
import { isEligible, nextEligibleDate } from "../../utils/dates.js";
import type { PublicUser, UserDoc } from "./user.interface.js";

export const toPublicUser = (doc: UserDoc): PublicUser => ({
  id: doc._id.toHexString(),
  name: doc.name,
  email: doc.email,
  image: doc.image ?? null,
  coverImage: doc.coverImage || null,
  role: doc.role ?? "donor",
  status: doc.status ?? "active",
  bloodGroup: doc.bloodGroup ?? null,
  districtId: doc.districtId ?? null,
  district: doc.district ?? null,
  upazilaId: doc.upazilaId ?? null,
  upazila: doc.upazila ?? null,
  lastDonatedAt: doc.lastDonatedAt ?? null,
  nextEligibleAt: nextEligibleDate(doc.lastDonatedAt),
  eligible: isEligible(doc.lastDonatedAt),
  available: doc.available !== false,
  emailNearby: doc.emailNearby !== false,
  profileComplete: isProfileComplete(doc),
  createdAt: doc.createdAt ?? null,
});

// blood group, district and upazila filled in (a social sign-up has none of them at first)
export const isProfileComplete = (doc: Pick<UserDoc, "bloodGroup" | "districtId" | "upazilaId">) =>
  Boolean(doc.bloodGroup && doc.districtId && doc.upazilaId);

// the same rule as a query, for donor search, the map and match emails
export const completeProfile: Filter<UserDoc> = {
  bloodGroup: { $in: [...BLOOD_GROUPS] },
  districtId: { $type: "string", $ne: "" },
  upazilaId: { $type: "string", $ne: "" },
};
