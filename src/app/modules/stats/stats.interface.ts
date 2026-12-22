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

type Trio = { donorsJoined: number; requestsPosted: number; donationsDone: number };

// everything the home page stats band needs in one call
export interface StatsBand {
  months: string[]; // last 6, "yyyy-mm", oldest first
  series: { donorsJoined: number[]; requestsPosted: number[]; donationsDone: number[] };
  thisMonth: Trio;
  thisWeek: Trio; // last 7 days
  totals: { donors: number; requests: number; donations: number };
  requestsByStatus: { pending: number; inprogress: number; done: number; canceled: number };
  openNow: number; // pending and the donation time is still ahead
  donorsByGroup: Array<{ bloodGroup: BloodGroup; count: number }>;
  coveredDistrictIds: string[];
  totalDistricts: number;
}
