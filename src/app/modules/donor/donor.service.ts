import type { Filter } from "mongodb";
import { usersCol } from "../../config/collections.js";
import type { UserDoc } from "../user/user.interface.js";
import type { PublicDonor } from "./donor.interface.js";
import type { DonorSearch } from "./donor.validation.js";

const MAX_RESULTS = 100;

async function search(query: DonorSearch): Promise<PublicDonor[]> {
  // blocked accounts never show up in the search
  const filter: Filter<UserDoc> = { status: { $ne: "blocked" } };
  if (query.bloodGroup) filter.bloodGroup = query.bloodGroup;
  if (query.districtId) filter.districtId = query.districtId;
  if (query.upazilaId) filter.upazilaId = query.upazilaId;

  const docs = await (await usersCol())
    .find(filter, { projection: { name: 1, image: 1, bloodGroup: 1, district: 1, upazila: 1 } })
    .sort({ name: 1 })
    .limit(MAX_RESULTS)
    .toArray();

  return docs.map((doc) => ({
    id: doc._id.toHexString(),
    name: doc.name,
    image: doc.image ?? null,
    bloodGroup: doc.bloodGroup ?? null,
    district: doc.district ?? null,
    upazila: doc.upazila ?? null,
  }));
}

export const donorService = { search };
