import type { Filter } from "mongodb";
import type { DonationRequestDoc } from "../request/request.interface.js";
import type { UserDoc } from "../user/user.interface.js";
import { fundingsCol, requestsCol, usersCol } from "../../config/collections.js";
import { BLOOD_GROUPS, REQUEST_STATUSES, TIME_ZONE } from "../../utils/constants.js";
import { addDays, addMonths, dhakaDate, dhakaDayStart, mondayOf, stillAheadFilter } from "../../utils/dates.js";
import type { BloodGroup } from "../../utils/constants.js";
import { geoService } from "../geo/geo.service.js";
import type { ActivityEvent, DistrictCoverage, StatsBand, DashboardStats, GroupNeed, NeedLevel, PublicStats } from "./stats.interface.js";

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

const WEIGHT = { critical: 3, urgent: 2, normal: 1 } as const;

// critical: 2+ critical asks or a big pile; high: any critical or a few asks; normal: the rest
export function needLevel(criticalCount: number, score: number): NeedLevel {
  if (criticalCount >= 2 || score >= 6) return "critical";
  if (criticalCount >= 1 || score >= 3) return "high";
  return "normal";
}

async function need(): Promise<GroupNeed[]> {
  const rows = await (await requestsCol())
    .aggregate<{ _id: { bloodGroup: string; urgency: keyof typeof WEIGHT }; count: number }>([
      // "right now" numbers: pending and the donation time has not passed yet
      { $match: { status: "pending", ...stillAheadFilter() } },
      { $group: { _id: { bloodGroup: "$bloodGroup", urgency: { $ifNull: ["$urgency", "normal"] } }, count: { $sum: 1 } } },
    ])
    .toArray();

  return BLOOD_GROUPS.map((bloodGroup) => {
    const mine = rows.filter((r) => r._id.bloodGroup === bloodGroup);
    const count = (u: keyof typeof WEIGHT) => mine.filter((r) => r._id.urgency === u).reduce((n, r) => n + r.count, 0);
    const criticalCount = count("critical");
    const urgentCount = count("urgent");
    const openCount = mine.reduce((n, r) => n + r.count, 0);
    const score = criticalCount * WEIGHT.critical + urgentCount * WEIGHT.urgent + (openCount - criticalCount - urgentCount) * WEIGHT.normal;
    return { bloodGroup, openCount, criticalCount, urgentCount, score, level: needLevel(criticalCount, score) };
  });
}

// newest requests posted, donations finished and people joining, merged into one feed
async function activity(limit: number): Promise<ActivityEvent[]> {
  const [requests, users] = await Promise.all([requestsCol(), usersCol()]);
  const [posted, done, joined] = await Promise.all([
    requests.find({}, { projection: { bloodGroup: 1, recipientDistrict: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(limit).toArray(),
    requests
      .find({ status: "done" }, { projection: { bloodGroup: 1, recipientDistrict: 1, statusHistory: 1, updatedAt: 1 } })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .toArray(),
    users
      .find({ status: { $ne: "blocked" } }, { projection: { bloodGroup: 1, district: 1, createdAt: 1 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray(),
  ]);

  const events: ActivityEvent[] = [
    ...posted.map((r) => ({ type: "request_posted" as const, bloodGroup: r.bloodGroup, district: r.recipientDistrict, at: r.createdAt })),
    ...done.map((r) => ({
      type: "donation_done" as const,
      bloodGroup: r.bloodGroup,
      district: r.recipientDistrict,
      at: r.statusHistory?.filter((h) => h.status === "done").at(-1)?.at ?? r.updatedAt,
    })),
    ...joined
      .filter((u) => u.createdAt)
      .map((u) => ({ type: "donor_joined" as const, bloodGroup: u.bloodGroup ?? null, district: u.district ?? null, at: u.createdAt! })),
  ];
  // nothing from the future (a request marked done before its date keeps the real time anyway)
  const now = Date.now();
  return events
    .filter((e) => new Date(e.at).getTime() <= now)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, limit);
}

// a few profile photos for the home page, just the image links: available people first, then the newest
async function faces(limit: number): Promise<string[]> {
  const rows = await (await usersCol())
    .aggregate<{ image: string }>([
      { $match: { status: { $ne: "blocked" }, image: { $regex: /^https:\/\// } } },
      { $addFields: { availableRank: { $cond: [{ $eq: ["$available", false] }, 1, 0] } } },
      { $sort: { availableRank: 1, createdAt: -1, _id: -1 } },
      { $limit: limit * 2 },
      { $project: { _id: 0, image: 1 } },
    ])
    .toArray();
  return [...new Set(rows.map((r) => r.image))].slice(0, limit);
}

// donors per district (all groups or one), counts only. blocked accounts are left out
async function coverage(bloodGroup?: BloodGroup): Promise<DistrictCoverage[]> {
  const rows = await (await usersCol())
    .aggregate<{ _id: string; donors: number }>([
      { $match: { status: { $ne: "blocked" }, districtId: { $type: "string", $ne: "" }, ...(bloodGroup ? { bloodGroup } : {}) } },
      { $group: { _id: "$districtId", donors: { $sum: 1 } } },
      { $sort: { donors: -1, _id: 1 } },
    ])
    .toArray();
  return rows.map((r) => ({ districtId: r._id, donors: r.donors }));
}

// the home page band: totals, 6 month series, breakdowns and which districts have donors
async function band(): Promise<StatsBand> {
  const today = dhakaDate();
  const thisMonth = today.slice(0, 7);
  const months = Array.from({ length: MONTHS }, (_, i) => addMonths(thisMonth, i - (MONTHS - 1)));
  const from = dhakaDayStart(`${months[0]}-01`);
  const weekFrom = dhakaDayStart(addDays(today, -6));
  const byMonth = { $dateToString: { date: "$createdAt", format: "%Y-%m", timezone: TIME_ZONE } };

  const [users, requests] = await Promise.all([usersCol(), requestsCol()]);
  const activeUsers = { status: { $ne: "blocked" as const } };
  const [joined, posted, doneDocs, statusRows, openNow, groupRows, districtIds, donors, weekJoined, weekPosted] = await Promise.all([
    users.aggregate<Bucket>([{ $match: { ...activeUsers, createdAt: { $gte: from } } }, { $group: { _id: byMonth, count: { $sum: 1 } } }]).toArray(),
    requests.aggregate<Bucket>([{ $match: { createdAt: { $gte: from } } }, { $group: { _id: byMonth, count: { $sum: 1 } } }]).toArray(),
    requests.find({ status: "done" }, { projection: { statusHistory: 1, updatedAt: 1 } }).toArray(),
    requests.aggregate<Bucket>([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    requests.countDocuments({ status: "pending", ...(stillAheadFilter() as Filter<DonationRequestDoc>) }),
    users.aggregate<Bucket>([{ $match: activeUsers }, { $group: { _id: "$bloodGroup", count: { $sum: 1 } } }]).toArray(),
    users.distinct("districtId", activeUsers),
    users.countDocuments(activeUsers),
    users.countDocuments({ ...activeUsers, createdAt: { $gte: weekFrom } }),
    requests.countDocuments({ createdAt: { $gte: weekFrom } }),
  ]);

  // a donation counts in the month it was marked done
  const doneAt = doneDocs.map((r) => new Date(r.statusHistory?.filter((h) => h.status === "done").at(-1)?.at ?? r.updatedAt));
  const doneBuckets: Bucket[] = months.map((month) => ({ _id: month, count: doneAt.filter((d) => dhakaDate(d).startsWith(month)).length }));
  const monthly = (buckets: Bucket[]) => fill(months, buckets).map(({ key, count }) => ({ month: key, count }));
  const statusCount = (s: string) => statusRows.find((r) => r._id === s)?.count ?? 0;
  const donorsMonthly = monthly(joined);
  const requestsMonthly = monthly(posted);
  const donationsMonthly = monthly(doneBuckets);

  return {
    donors: {
      total: donors,
      thisMonth: donorsMonthly.at(-1)!.count,
      thisWeek: weekJoined,
      monthly: donorsMonthly,
      byGroup: fill([...BLOOD_GROUPS], groupRows).map(({ key, count }) => ({ bloodGroup: key as BloodGroup, count })),
    },
    requests: {
      total: statusRows.reduce((n, r) => n + r.count, 0),
      thisMonth: requestsMonthly.at(-1)!.count,
      thisWeek: weekPosted,
      monthly: requestsMonthly,
      open: openNow,
      byStatus: { pending: statusCount("pending"), inprogress: statusCount("inprogress"), done: statusCount("done"), canceled: statusCount("canceled") },
    },
    donations: {
      total: doneDocs.length,
      thisMonth: donationsMonthly.at(-1)!.count,
      thisWeek: doneAt.filter((d) => d >= weekFrom).length,
      monthly: donationsMonthly,
    },
    districts: {
      covered: districtIds.filter((id): id is string => typeof id === "string" && !!geoService.district(id)).sort((a, b) => Number(a) - Number(b)),
      total: geoService.districts().length,
    },
    updatedAt: new Date(),
  };
}

export const statsService = { publicStats, dashboardStats, need, activity, faces, coverage, band };
