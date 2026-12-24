export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export const ROLES = ["donor", "volunteer", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const USER_STATUSES = ["active", "blocked"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const REQUEST_STATUSES = ["pending", "inprogress", "done", "canceled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

// most urgent first, the order the public list uses
export const URGENCIES = ["critical", "urgent", "normal"] as const;
export type Urgency = (typeof URGENCIES)[number];

// bangladesh is utc+6 all year, no daylight saving
export const TIME_ZONE = "Asia/Dhaka";
export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

// red cell donors that suit each patient group, e.g. a B- patient can take B- or O-
export const CAN_RECEIVE_FROM: Record<BloodGroup, BloodGroup[]> = {
  "A+": ["A+", "A-", "O+", "O-"],
  "A-": ["A-", "O-"],
  "B+": ["B+", "B-", "O+", "O-"],
  "B-": ["B-", "O-"],
  "AB+": [...BLOOD_GROUPS],
  "AB-": ["AB-", "A-", "B-", "O-"],
  "O+": ["O+", "O-"],
  "O-": ["O-"],
};

// "I can't make it": the short reasons a donor can pick
export const WITHDRAW_REASONS = ["not_well", "cant_travel", "schedule", "other"] as const;
export const REPORT_REASONS = ["money", "fake", "filled", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export type WithdrawReason = (typeof WITHDRAW_REASONS)[number];

export const MAX_UNITS = 4;
