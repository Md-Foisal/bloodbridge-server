import type { BloodGroup, RequestStatus } from "../../utils/constants.js";

export interface PublicStats {
  donors: number;
  requests: number;
  done: number;
  districtsCovered: number;
}

export interface DashboardStats {
  totalDonors: number;
  totalUsers: number;
  totalFunding: number;
  totalRequests: number;
  byStatus: Array<{ status: RequestStatus; count: number }>;
  daily: Array<{ date: string; count: number }>; // last 14 days, yyyy-mm-dd
  peakDay: { date: string; count: number }; // busiest of those 14 days
  averagePerDay: number; // requests per day over those 14 days, 1 decimal
  weekly: Array<{ week: string; count: number }>; // last 8 weeks, monday yyyy-mm-dd
  monthly: Array<{ month: string; count: number }>; // last 6 months, yyyy-mm
  bloodGroups: Array<{ bloodGroup: BloodGroup; count: number }>;
}

export type NeedLevel = "critical" | "high" | "normal";

// how much each blood group is needed right now, from the pending requests
export interface GroupNeed {
  bloodGroup: BloodGroup;
  openCount: number;
  criticalCount: number;
  urgentCount: number;
  score: number; // critical 3, urgent 2, normal 1
  level: NeedLevel;
  readyCount: number; // donors who could give today, same as band donors.availableByGroup
  openAgo: number; // open count 24 hours ago, for the trend arrow
}

export type ActivityType = "request_posted" | "donation_done" | "donor_joined";

// one line of the "happening now" feed, no names or emails
export interface ActivityEvent {
  type: ActivityType;
  bloodGroup: BloodGroup | null;
  district: string | null;
  at: Date;
}

// how many donors live in each district, for the map
export interface DistrictCoverage {
  districtId: string;
  donors: number;
}

type Monthly = Array<{ month: string; count: number }>; // 6, oldest first, this month last

export const BAND_RANGES = ["7d", "6m", "all"] as const;
export type BandRange = (typeof BAND_RANGES)[number];

// key is "yyyy-mm-dd" for 7d and "yyyy-mm" for 6m and all
type PerGroup = Array<{ bloodGroup: BloodGroup; count: number }>; // x8 in BLOOD_GROUPS order
type Series = Array<{ key: string; count: number }>;
type Counts = { total: number; thisMonth: number; lastMonth: number; thisWeek: number; monthly: Monthly; series: Series; rangeCount: number };

// everything the home page stats band needs in one call
export interface StatsBand {
  range: BandRange;
  unit: "day" | "month";
  lastMonth: string; // "yyyy-mm" of the month before this one, for "vs November"
  donors: Counts & {
    byGroup: PerGroup; // all unblocked
    availableByGroup: PerGroup; // could give today: available on and 90+ days since the last donation
  };
  requests: Counts & {
    open: number; // pending and the donation time is still ahead
    openByGroup: PerGroup; // the same open requests per group, adds up to open
    byStatus: { pending: number; inprogress: number; done: number; canceled: number };
  };
  donations: Counts;
  districts: { covered: string[]; total: number };
  updatedAt: Date;
}

// "how a request moves" numbers from the last 180 days. count = how many requests a figure
// is based on, the figure is null only when count is 0
export interface RequestFlow {
  toDonor: { medianMinutes: number | null; count: number }; // posted -> first donor stepping in
  toDone: { medianMinutes: number | null; count: number }; // in progress -> done
  doneIn24h: { share: number | null; count: number }; // 0-1 of done requests, posted -> done within 24 h
  canceled: { share: number | null; count: number }; // 0-1, canceled / (done + canceled)
  updatedAt: Date;
}

// a district where someone got a donor lately (no personal data)
export interface HelpedDistrict {
  districtId: string;
  count: number; // requests that got a donor or were done in the window
  lastAt: Date; // the latest of those steps
}
