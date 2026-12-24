import type { Filter } from "mongodb";
import type { DonationRequestDoc } from "../request/request.interface.js";
import type { UserDoc } from "../user/user.interface.js";
import { fundingsCol, requestsCol, usersCol } from "../../config/collections.js";
import { BLOOD_GROUPS, REQUEST_STATUSES, TIME_ZONE } from "../../utils/constants.js";
import { DONATION_GAP_DAYS, addDays, addMonths, dhakaDate, dhakaDayStart, mondayOf, stillAheadFilter } from "../../utils/dates.js";
import type { BloodGroup } from "../../utils/constants.js";
import { geoService } from "../geo/geo.service.js";
import type { ActivityEvent, BandRange, HelpedDistrict, RequestFlow, DistrictCoverage, StatsBand, DashboardStats, GroupNeed, NeedLevel, PublicStats } from "./stats.interface.js";
import { completeProfile } from "../user/user.utils.js";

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
  const daily = fill(days, f.daily).map(({ key, count }) => ({ date: key, count }));
  // the busiest of the 14 days (the latest one on a tie) and the average per day
  const peak = daily.reduce((best, d) => (d.count >= best.count ? d : best), daily[0]);
  const perDay = Math.round((daily.reduce((n, d) => n + d.count, 0) / daily.length) * 10) / 10;

  return {
    totalDonors,
    totalUsers,
    totalFunding: fundingSum[0]?.total ?? 0,
    totalRequests: f.total[0]?.n ?? 0,
    byStatus: fill([...REQUEST_STATUSES], f.byStatus).map(({ key, count }) => ({ status: key as (typeof REQUEST_STATUSES)[number], count })),
    bloodGroups: fill([...BLOOD_GROUPS], f.bloodGroups).map(({ key, count }) => ({ bloodGroup: key as (typeof BLOOD_GROUPS)[number], count })),
    daily,
    peakDay: peak,
    averagePerDay: perDay,
    weekly: fill(weeks, f.weekly).map(({ key, count }) => ({ week: key, count })),
    monthly: fill(months, f.monthly).map(({ key, count }) => ({ month: key, count })),
  };
}

// ---- per group numbers shared by /stats/band and /stats/need, so the two never disagree ----

// open right now = pending and the donation time is still ahead (same rule as current=true)
const openRowsByGroup = async () =>
  (await requestsCol())
    .aggregate<Bucket>([{ $match: { status: "pending", ...stillAheadFilter() } }, { $group: { _id: "$bloodGroup", count: { $sum: 1 } } }])
    .toArray();

// could give blood today: not blocked, "available" on, and 90 days since the last donation (same rule as donor search)
const readyRowsByGroup = async () =>
  (await usersCol())
    .aggregate<Bucket>([
      {
        $match: {
          status: { $ne: "blocked" },
          ...completeProfile,
          available: { $ne: false },
          $or: [{ lastDonatedAt: { $in: [null, ""] } }, { lastDonatedAt: { $lte: addDays(dhakaDate(), -DONATION_GAP_DAYS) } }],
        },
      },
      { $group: { _id: "$bloodGroup", count: { $sum: 1 } } },
    ])
    .toArray();

// what was open at an earlier moment: posted by then, still pending at that time
// (going by the status history) and its donation time still ahead of that moment
async function openRowsAt(at: Date): Promise<Bucket[]> {
  const docs = await (await requestsCol())
    .find(
      { createdAt: { $lte: at }, ...(stillAheadFilter(at) as Filter<DonationRequestDoc>) },
      { projection: { bloodGroup: 1, status: 1, statusHistory: 1 } },
    )
    .toArray();
  const counts = new Map<string, number>();
  for (const r of docs) {
    const before = (r.statusHistory ?? []).filter((h) => new Date(h.at).getTime() <= at.getTime());
    const statusThen = before.length ? before.at(-1)!.status : "pending";
    if (statusThen === "pending") counts.set(r.bloodGroup, (counts.get(r.bloodGroup) ?? 0) + 1);
  }
  return [...counts].map(([_id, count]) => ({ _id, count }));
}

const countIn = (rows: Bucket[], group: string) => rows.find((r) => r._id === group)?.count ?? 0;

const WEIGHT = { critical: 3, urgent: 2, normal: 1 } as const;

// critical: 2+ critical asks or a big pile; high: any critical or a few asks; normal: the rest
export function needLevel(criticalCount: number, score: number): NeedLevel {
  if (criticalCount >= 2 || score >= 6) return "critical";
  if (criticalCount >= 1 || score >= 3) return "high";
  return "normal";
}

async function need(): Promise<GroupNeed[]> {
  const dayAgo = new Date(Date.now() - 24 * 36e5);
  const [ready, openBefore] = await Promise.all([readyRowsByGroup(), openRowsAt(dayAgo)]);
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
    return {
      bloodGroup,
      openCount,
      criticalCount,
      urgentCount,
      score,
      level: needLevel(criticalCount, score),
      readyCount: countIn(ready, bloodGroup),
      openAgo: countIn(openBefore, bloodGroup),
    };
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
      // never the old stock photos from earlier demo data
      { $match: { status: { $ne: "blocked" }, image: { $regex: /^https:\/\//, $not: /randomuser\.me/i } } },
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
      { $match: { status: { $ne: "blocked" }, ...completeProfile, ...(bloodGroup ? { bloodGroup } : {}) } },
      { $group: { _id: "$districtId", donors: { $sum: 1 } } },
      { $sort: { donors: -1, _id: 1 } },
    ])
    .toArray();
  return rows.map((r) => ({ districtId: r._id, donors: r.donors }));
}

// the home page band: totals, a series for the chosen range, breakdowns and which districts have donors
// 7d = one point a day for the last 7 days, 6m = last 6 months, all = every month since the first record
async function band(range: BandRange = "6m"): Promise<StatsBand> {
  const today = dhakaDate();
  const thisMonth = today.slice(0, 7);
  const lastMonth = addMonths(thisMonth, -1);
  const byDay = { $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone: TIME_ZONE } };

  const [users, requests] = await Promise.all([usersCol(), requestsCol()]);
  const activeUsers = { status: { $ne: "blocked" as const } };
  const [joinedDays, postedDays, doneDocs, statusRows, openNow, groupRows, districtIds, donors, openGroupRows, readyGroupRows] = await Promise.all([
    users.aggregate<Bucket>([{ $match: { ...activeUsers, createdAt: { $exists: true } } }, { $group: { _id: byDay, count: { $sum: 1 } } }]).toArray(),
    requests.aggregate<Bucket>([{ $group: { _id: byDay, count: { $sum: 1 } } }]).toArray(),
    requests.find({ status: "done" }, { projection: { statusHistory: 1, updatedAt: 1 } }).toArray(),
    requests.aggregate<Bucket>([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    requests.countDocuments({ status: "pending", ...(stillAheadFilter() as Filter<DonationRequestDoc>) }),
    users.aggregate<Bucket>([{ $match: activeUsers }, { $group: { _id: "$bloodGroup", count: { $sum: 1 } } }]).toArray(),
    users.distinct("districtId", activeUsers),
    users.countDocuments(activeUsers),
    openRowsByGroup(),
    readyRowsByGroup(),
  ]);

  // a donation counts on the day it was marked done
  const doneDays = new Map<string, number>();
  for (const r of doneDocs) {
    const day = dhakaDate(new Date(r.statusHistory?.filter((h) => h.status === "done").at(-1)?.at ?? r.updatedAt));
    doneDays.set(day, (doneDays.get(day) ?? 0) + 1);
  }
  const toMap = (rows: Bucket[]) => new Map(rows.filter((r) => r._id).map((r) => [r._id, r.count]));
  const perDay = { donors: toMap(joinedDays), requests: toMap(postedDays), donations: doneDays };

  // all the keys for each range, oldest first
  const sixMonths = Array.from({ length: MONTHS }, (_, i) => addMonths(thisMonth, i - (MONTHS - 1)));
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const firstDay = [...perDay.donors.keys(), ...perDay.requests.keys(), ...perDay.donations.keys()].sort()[0] ?? today;
  const allMonths: string[] = [];
  for (let m = firstDay.slice(0, 7); m <= thisMonth; m = addMonths(m, 1)) allMonths.push(m);
  const keys = range === "7d" ? week : range === "all" ? allMonths : sixMonths;

  // a key is a day or a month, a day key starts with its month
  const sum = (days: Map<string, number>, prefix: string) => [...days].reduce((n, [day, c]) => (day.startsWith(prefix) ? n + c : n), 0);
  const part = (days: Map<string, number>) => {
    const series = keys.map((key) => ({ key, count: sum(days, key) }));
    return {
      thisMonth: sum(days, thisMonth),
      lastMonth: sum(days, lastMonth),
      thisWeek: week.reduce((n, d) => n + (days.get(d) ?? 0), 0),
      monthly: sixMonths.map((month) => ({ month, count: sum(days, month) })),
      series,
      rangeCount: series.reduce((n, p) => n + p.count, 0), // added in the chosen range
    };
  };
  const statusCount = (s: string) => statusRows.find((r) => r._id === s)?.count ?? 0;
  const perGroup = (rows: Bucket[]) => fill([...BLOOD_GROUPS], rows).map(({ key, count }) => ({ bloodGroup: key as BloodGroup, count }));

  return {
    range,
    unit: range === "7d" ? "day" : "month",
    lastMonth,
    donors: {
      total: donors,
      ...part(perDay.donors),
      byGroup: perGroup(groupRows),
      availableByGroup: perGroup(readyGroupRows),
    },
    requests: {
      total: statusRows.reduce((n, r) => n + r.count, 0),
      ...part(perDay.requests),
      open: openNow,
      openByGroup: perGroup(openGroupRows),
      byStatus: { pending: statusCount("pending"), inprogress: statusCount("inprogress"), done: statusCount("done"), canceled: statusCount("canceled") },
    },
    donations: { total: doneDocs.length, ...part(perDay.donations) },
    districts: {
      covered: districtIds.filter((id): id is string => typeof id === "string" && !!geoService.district(id)).sort((a, b) => Number(a) - Number(b)),
      total: geoService.districts().length,
    },
    updatedAt: new Date(),
  };
}

// ---- how requests move: pending -> inprogress -> done (or canceled), from real timestamps ----

const MINUTE_MS = 60_000;
const FLOW_DAYS = 180;

// null only when there is nothing to go by, the client hides small counts itself
const medianMinutes = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round((sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) / MINUTE_MS);
};
const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) / 100 : null);

async function flow(): Promise<RequestFlow> {
  const docs = await (await requestsCol())
    .find(
      { status: { $ne: "pending" }, createdAt: { $gte: new Date(Date.now() - FLOW_DAYS * 864e5) } },
      { projection: { status: 1, statusHistory: 1, createdAt: 1, updatedAt: 1 } },
    )
    .toArray();

  const toDonor: number[] = [];
  const toDone: number[] = [];
  let done = 0;
  let doneIn24h = 0;
  let canceled = 0;
  for (const r of docs) {
    const history = (r.statusHistory ?? []).map((h) => ({ status: h.status, at: new Date(h.at).getTime() }));
    const created = new Date(r.createdAt).getTime();
    const updated = new Date(r.updatedAt).getTime();
    // the first time a donor stepped in (no history: an in progress one changed last at updatedAt)
    const taken = history.find((h) => h.status === "inprogress")?.at ?? (r.status === "inprogress" ? updated : null);
    if (taken !== null && taken >= created) toDonor.push(taken - created);

    if (r.status === "done") {
      done += 1;
      const finished = history.filter((h) => h.status === "done").at(-1)?.at ?? updated;
      // the in progress step just before it was finished
      const before = history.filter((h) => h.status === "inprogress" && h.at <= finished).at(-1)?.at ?? null;
      if (before !== null) toDone.push(finished - before);
      if (finished - created <= 24 * 60 * MINUTE_MS) doneIn24h += 1;
    }
    if (r.status === "canceled") canceled += 1;
  }
  return {
    toDonor: { medianMinutes: medianMinutes(toDonor), count: toDonor.length },
    toDone: { medianMinutes: medianMinutes(toDone), count: toDone.length },
    doneIn24h: { share: share(doneIn24h, done), count: done },
    canceled: { share: share(canceled, done + canceled), count: done + canceled },
    updatedAt: new Date(),
  };
}

// districts where a request got a donor (in progress) or was done lately, for the green on the map.
// only the district id, how many and when: no names, no request ids
async function helped(hours: number): Promise<HelpedDistrict[]> {
  const since = new Date(Date.now() - hours * 36e5);
  return (await requestsCol())
    .aggregate<HelpedDistrict>([
      { $match: { status: { $in: ["inprogress", "done"] }, statusHistory: { $elemMatch: { status: { $in: ["inprogress", "done"] }, at: { $gte: since } } } } },
      { $unwind: "$statusHistory" },
      { $match: { "statusHistory.status": { $in: ["inprogress", "done"] }, "statusHistory.at": { $gte: since } } },
      // one request counts once per district, at its latest step
      { $group: { _id: "$_id", districtId: { $first: "$recipientDistrictId" }, lastAt: { $max: "$statusHistory.at" } } },
      { $group: { _id: "$districtId", count: { $sum: 1 }, lastAt: { $max: "$lastAt" } } },
      { $sort: { lastAt: -1 } },
      { $project: { _id: 0, districtId: "$_id", count: 1, lastAt: 1 } },
    ])
    .toArray();
}

export const statsService = { helped, flow, publicStats, dashboardStats, need, activity, faces, coverage, band };
