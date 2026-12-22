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
