import type { Filter } from "mongodb";
import { usersCol } from "../../config/collections.js";
import { CAN_RECEIVE_FROM } from "../../utils/constants.js";
import { addDays, DONATION_GAP_DAYS, dhakaDate, nextEligibleDate } from "../../utils/dates.js";
import { paged, skipFor } from "../../utils/pagination.js";
import type { UserDoc } from "../user/user.interface.js";
import { completeProfile } from "../user/user.utils.js";
import type { PublicDonor } from "./donor.interface.js";
import type { DonorSearch } from "./donor.validation.js";

type Row = Pick<UserDoc, "_id" | "name" | "image" | "bloodGroup" | "district" | "upazila" | "lastDonatedAt"> & {
  eligible: boolean;
  available: boolean;
};

async function search(query: DonorSearch) {
  // blocked accounts never show up, a social sign-up shows up once the profile has a blood group and a place
  const filter: Filter<UserDoc> = { status: { $ne: "blocked" }, ...completeProfile };
  const groups = query.bloodGroup ? (query.includeCompatible ? CAN_RECEIVE_FROM[query.bloodGroup] : [query.bloodGroup]) : null;
  if (groups) filter.bloodGroup = { $in: groups };
  if (query.districtId) filter.districtId = query.districtId;
  if (query.upazilaId) filter.upazilaId = query.upazilaId;

  // donated on or before this day -> can donate again today ("yyyy-mm-dd" strings sort like dates)
  const lastOkDay = addDays(dhakaDate(), -DONATION_GAP_DAYS);

  // everyone matching is shown, page by page: the exact group first, then compatible ones,
  // and inside each available and eligible, then resting after a recent donation, then switched off
  const [result] = await (await usersCol())
    .aggregate<{ rows: Row[]; total: Array<{ n: number }> }>([
      { $match: filter },
      {
        $addFields: {
          eligible: {
            $or: [{ $not: [{ $ifNull: ["$lastDonatedAt", false] }] }, { $lte: ["$lastDonatedAt", lastOkDay] }],
          },
          available: { $ne: ["$available", false] },
          exact: query.bloodGroup ? { $eq: ["$bloodGroup", query.bloodGroup] } : true,
        },
      },
      { $addFields: { rank: { $cond: [{ $not: "$available" }, 2, { $cond: ["$eligible", 0, 1] }] } } },
      {
        $facet: {
          rows: [
            { $sort: { exact: -1, rank: 1, name: 1, _id: 1 } },
            { $skip: skipFor(query) },
            { $limit: query.limit },
            { $project: { name: 1, image: 1, bloodGroup: 1, district: 1, upazila: 1, lastDonatedAt: 1, eligible: 1, available: 1 } },
          ],
          total: [{ $count: "n" }],
        },
      },
    ])
    .toArray();

  const data: PublicDonor[] = result.rows.map((row) => ({
    id: row._id.toHexString(),
    name: row.name,
    image: row.image ?? null,
    bloodGroup: row.bloodGroup ?? null,
    district: row.district ?? null,
    upazila: row.upazila ?? null,
    eligible: row.eligible,
    available: row.available,
    nextEligibleAt: row.eligible ? null : nextEligibleDate(row.lastDonatedAt),
    match: !query.bloodGroup || row.bloodGroup === query.bloodGroup ? "exact" : "compatible",
  }));
  return paged(data, result.total[0]?.n ?? 0, query);
}

export const donorService = { search };
