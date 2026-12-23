import type { Filter } from "mongodb";
import { usersCol } from "../../config/collections.js";
import { addDays, DONATION_GAP_DAYS, dhakaDate, nextEligibleDate } from "../../utils/dates.js";
import type { UserDoc } from "../user/user.interface.js";
import { completeProfile } from "../user/user.utils.js";
import type { PublicDonor } from "./donor.interface.js";
import type { DonorSearch } from "./donor.validation.js";

const MAX_RESULTS = 100;

type Row = Pick<UserDoc, "_id" | "name" | "image" | "bloodGroup" | "district" | "upazila" | "lastDonatedAt"> & {
  eligible: boolean;
  available: boolean;
};

async function search(query: DonorSearch): Promise<PublicDonor[]> {
  // blocked accounts never show up in the search
  // a social sign-up shows up once the profile has a blood group and a place
  const filter: Filter<UserDoc> = { status: { $ne: "blocked" }, ...completeProfile };
  if (query.bloodGroup) filter.bloodGroup = query.bloodGroup;
  if (query.districtId) filter.districtId = query.districtId;
  if (query.upazilaId) filter.upazilaId = query.upazilaId;

  // donated on or before this day -> can donate again today ("yyyy-mm-dd" strings sort like dates)
  const lastOkDay = addDays(dhakaDate(), -DONATION_GAP_DAYS);

  // everyone matching is shown: available and eligible first, then available but resting
  // after a recent donation, then the people who switched "available" off
  const rows = await (await usersCol())
    .aggregate<Row>([
      { $match: filter },
      {
        $addFields: {
          eligible: {
            $or: [{ $not: [{ $ifNull: ["$lastDonatedAt", false] }] }, { $lte: ["$lastDonatedAt", lastOkDay] }],
          },
          available: { $ne: ["$available", false] },
        },
      },
      { $addFields: { rank: { $cond: [{ $not: "$available" }, 2, { $cond: ["$eligible", 0, 1] }] } } },
      { $sort: { rank: 1, name: 1 } },
      { $limit: MAX_RESULTS },
      { $project: { name: 1, image: 1, bloodGroup: 1, district: 1, upazila: 1, lastDonatedAt: 1, eligible: 1, available: 1 } },
    ])
    .toArray();

  return rows.map((row) => ({
    id: row._id.toHexString(),
    name: row.name,
    image: row.image ?? null,
    bloodGroup: row.bloodGroup ?? null,
    district: row.district ?? null,
    upazila: row.upazila ?? null,
    eligible: row.eligible,
    available: row.available,
    nextEligibleAt: row.eligible ? null : nextEligibleDate(row.lastDonatedAt),
  }));
}

export const donorService = { search };
