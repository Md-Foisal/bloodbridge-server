import type { Filter } from "mongodb";
import type { UserDoc } from "../user/user.interface.js";
import { fundingsCol, requestsCol, usersCol } from "../../config/collections.js";
import { BLOOD_GROUPS, REQUEST_STATUSES, TIME_ZONE } from "../../utils/constants.js";
import { addDays, addMonths, dhakaDate, dhakaDayStart, mondayOf } from "../../utils/dates.js";
import type { DashboardStats, PublicStats } from "./stats.interface.js";

type Bucket = { _id: string; count: number };

const DAYS = 14;
const WEEKS = 8;
const MONTHS = 6;

// non admin, non volunteer accounts
const donorFilter: Filter<UserDoc> = { role: { $nin: ["admin", "volunteer"] } };

// every slot in the range shows up, with 0 when nothing happened that day/week/month
const fill = (keys: string[], buckets: Bucket[]) => {
  const counts = new Map(buckets.map((b) => [b._id, b.count]));
  return keys.map((key) => ({ key, count: counts.get(key) ?? 0 }));
};

async function publicStats(): Promise<PublicStats> {
  const [users, requests] = await Promise.all([usersCol(), requestsCol()]);
  const [donors, total, done, userDistricts, requestDistricts] = await Promise.all([
    users.countDocuments({ status: { $ne: "blocked" } }),
    requests.countDocuments(),
    requests.countDocuments({ status: "done" }),
    users.distinct("districtId"),
    requests.distinct("recipientDistrictId"),
  ]);
  const districts = new Set([...userDistricts, ...requestDistricts].filter(Boolean));
  return { donors, requests: total, done, districtsCovered: districts.size };
}

async function dashboardStats(): Promise<DashboardStats> {
  const today = dhakaDate();
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, i - (DAYS - 1)));
  const thisMonday = mondayOf(today);
  const weeks = Array.from({ length: WEEKS }, (_, i) => addDays(thisMonday, (i - (WEEKS - 1)) * 7));
  const thisMonth = today.slice(0, 7);
  const months = Array.from({ length: MONTHS }, (_, i) => addMonths(thisMonth, i - (MONTHS - 1)));

  const [users, requests, fundings] = await Promise.all([usersCol(), requestsCol(), fundingsCol()]);

  const [totalDonors, totalUsers, fundingSum, facets] = await Promise.all([
    users.countDocuments(donorFilter),
    users.countDocuments(),
    fundings.aggregate<{ total: number }>([{ $match: { status: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]).toArray(),
    requests
      .aggregate<{
        total: Array<{ n: number }>;
        byStatus: Bucket[];
        bloodGroups: Bucket[];
        daily: Bucket[];
        weekly: Bucket[];
        monthly: Bucket[];
      }>([
        {
          $facet: {
            total: [{ $count: "n" }],
            byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
            bloodGroups: [{ $group: { _id: "$bloodGroup", count: { $sum: 1 } } }],
            daily: [
              { $match: { createdAt: { $gte: dhakaDayStart(days[0]) } } },
              { $group: { _id: { $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone: TIME_ZONE } }, count: { $sum: 1 } } },
            ],
            weekly: [
              { $match: { createdAt: { $gte: dhakaDayStart(weeks[0]) } } },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      date: { $dateTrunc: { date: "$createdAt", unit: "week", startOfWeek: "monday", timezone: TIME_ZONE } },
                      format: "%Y-%m-%d",
                      timezone: TIME_ZONE,
                    },
                  },
                  count: { $sum: 1 },
                },
              },
            ],
            monthly: [
              { $match: { createdAt: { $gte: dhakaDayStart(`${months[0]}-01`) } } },
              { $group: { _id: { $dateToString: { date: "$createdAt", format: "%Y-%m", timezone: TIME_ZONE } }, count: { $sum: 1 } } },
            ],
          },
        },
      ])
      .next(),
  ]);

  const f = facets ?? { total: [], byStatus: [], bloodGroups: [], daily: [], weekly: [], monthly: [] };
  return {
    totalDonors,
    totalUsers,
    totalFunding: fundingSum[0]?.total ?? 0,
    totalRequests: f.total[0]?.n ?? 0,
    byStatus: fill([...REQUEST_STATUSES], f.byStatus).map(({ key, count }) => ({ status: key as (typeof REQUEST_STATUSES)[number], count })),
    bloodGroups: fill([...BLOOD_GROUPS], f.bloodGroups).map(({ key, count }) => ({ bloodGroup: key as (typeof BLOOD_GROUPS)[number], count })),
    daily: fill(days, f.daily).map(({ key, count }) => ({ date: key, count })),
    weekly: fill(weeks, f.weekly).map(({ key, count }) => ({ week: key, count })),
    monthly: fill(months, f.monthly).map(({ key, count }) => ({ month: key, count })),
  };
}

export const statsService = { publicStats, dashboardStats };
