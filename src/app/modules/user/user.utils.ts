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
  createdAt: doc.createdAt ?? null,
});
